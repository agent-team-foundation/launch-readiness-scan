// Smoke test for render-report.mjs + report-template.html + the sample fixture.
// Run:  node --test .claude/skills/production-scan/scripts/render-report.test.mjs
//
// Guards the publish pipeline's two load-bearing invariants (determinism,
// escaping) plus template/script drift — so a broken template or renderer is
// caught here, not at runtime inside a production trial.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { computeReportKey, renderReport, sanitizeSlug } from './render-report.mjs';

const skillDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const template = readFileSync(join(skillDir, 'report-template.html'), 'utf8');
const fixture = () => JSON.parse(readFileSync(join(skillDir, 'fixtures', 'sample-scan-report.json'), 'utf8'));

const DATE = '20260630';
// Pinned: any change to the canonical hash serialization or the sanitize rules
// shows up here as a key regression, BEFORE it breaks re-scan dedup in prod.
const PINNED_KEY = 'serenakeyitan-tdoc-20260630-1ef54214';

test('renders the fixture deterministically with the pinned report_key', () => {
  const a = renderReport(fixture(), template, { date: DATE });
  const b = renderReport(fixture(), template, { date: DATE });
  assert.equal(a.key, PINNED_KEY);
  assert.equal(a.key, b.key);
  assert.equal(a.html, b.html);
});

test('rendered page carries the report content and no unfilled tokens', () => {
  const { html } = renderReport(fixture(), template, { date: DATE });
  assert.match(html, /serenakeyitan\/tdoc/);
  assert.match(html, /rc-score s-mid">83</);
  assert.match(html, /Prompt-and-Pray Merchant/);
  assert.match(html, /name="robots" content="noindex"/);
  assert.equal((html.match(/rc-fix-grouprow"/g) ?? []).length, 7, 'one group row per mustfix entry');
  assert.equal((html.match(/rc-bcell"/g) ?? []).length, 8, 'one breakdown cell per dimension');
  assert.doesNotMatch(html, /\{\{[A-Z0-9_]+\}\}/, 'no unfilled substitution tokens');
  assert.doesNotMatch(html, /<template id="tpl-[a-z-]+">/, 'item templates stripped from output');
});

test('blockers and minors render under separate banners (minors never under Must-Fix)', () => {
  const { html } = renderReport(fixture(), template, { date: DATE });
  // fixture = 2 High blockers + 5 Medium minors
  assert.match(html, /Must-Fix Before Launch/);
  assert.match(html, /Also Noted \(5\)/);
  // the Must-Fix banner must come BEFORE the Also Noted banner, and no Medium
  // tag may appear before the Also Noted banner (i.e. not under Must-Fix).
  const mustFixIdx = html.indexOf('Must-Fix Before Launch');
  const alsoIdx = html.indexOf('Also Noted');
  assert.ok(mustFixIdx > 0 && alsoIdx > mustFixIdx, 'Also Noted comes after Must-Fix');
  const underMustFix = html.slice(mustFixIdx, alsoIdx);
  assert.doesNotMatch(underMustFix, /ftag-medium/, 'no Medium (minor) card under the Must-Fix banner');
});

test('a minor-only report shows no Must-Fix banner and the clean-side CTA', () => {
  const scan = fixture();
  scan.mustfix = scan.mustfix.filter((f) => f.tag === 'Medium'); // drop the 2 blockers
  scan.summary = { fatal: 0, serious: 0, minor: scan.mustfix.length, n_a: 0 };
  const { html } = renderReport(scan, template, { date: DATE });
  assert.doesNotMatch(html, /Must-Fix Before Launch/, 'no Must-Fix banner when there are no blockers');
  assert.match(html, /Also Noted/);
  assert.match(html, /No blockers/, 'clean-side CTA, not "want them all fixed"');
});

test('card headline emoji: single grapheme passes, everything else falls back to 🤖', () => {
  const withEmoji = (v) => { const s = fixture(); s.verdict_emoji = v; return renderReport(s, template, { date: DATE }).html; };
  assert.match(renderReport(fixture(), template, { date: DATE }).html, /🤖 Prompt-and-Pray Merchant/,
    'absent → 🤖 fallback');
  assert.match(withEmoji('🏠'), /🏠 Prompt-and-Pray Merchant/, 'a single emoji passes');
  assert.match(withEmoji('🏳️‍🌈'), /🏳️‍🌈 Prompt-and-Pray Merchant/, 'a ZWJ emoji passes whole (not truncated)');
  assert.match(withEmoji('<img src=x>'), /🤖 Prompt-and-Pray Merchant/, 'markup → 🤖');
  assert.match(withEmoji('LOL'), /🤖 Prompt-and-Pray Merchant/, 'multi-grapheme text → 🤖');
  assert.match(withEmoji('💀💀💀'), /🤖 Prompt-and-Pray Merchant/, 'multi-emoji run → 🤖');
});

test('a clean scan (no findings) renders no Must-Fix / Also-Noted banner and the clean CTA', () => {
  const scan = fixture();
  scan.mustfix = [];
  scan.summary = { fatal: 0, serious: 0, minor: 0, n_a: 0 };
  const { html } = renderReport(scan, template, { date: DATE });
  assert.doesNotMatch(html, /Must-Fix Before Launch/);
  assert.doesNotMatch(html, /Also Noted/);
  assert.doesNotMatch(html, /<table class="rc-fixtable">\s*<tbody>\s*<\/tbody>/, 'no empty fix table');
  assert.match(html, /No blockers/);
});

test('a Critical (fatal) finding lands under Must-Fix, not Also Noted', () => {
  const scan = fixture();
  scan.mustfix = [
    { tag: 'Critical', title: 'leaked key', roast: 'r', evidence: 'a.ts:1 — x', cause: 'c', fix: 'f', verify: 'v' },
    ...scan.mustfix.filter((f) => f.tag === 'Medium'),
  ];
  scan.summary = { fatal: 1, serious: 0, minor: scan.mustfix.length - 1, n_a: 0 };
  const { html } = renderReport(scan, template, { date: DATE });
  const mustFixIdx = html.indexOf('Must-Fix Before Launch');
  const alsoIdx = html.indexOf('Also Noted');
  assert.ok(mustFixIdx > 0 && alsoIdx > mustFixIdx);
  assert.match(html.slice(mustFixIdx, alsoIdx), /ftag-critical/, 'the Critical card is under Must-Fix');
});

test('an invalid mustfix tag fails validation (no silent demotion)', () => {
  const scan = fixture();
  scan.mustfix[0].tag = 'Blocker';
  assert.throws(() => renderReport(scan, template, { date: DATE }), /invalid tag "Blocker"/);
});

test('report_key ignores volatile fields and tracks the finding set', () => {
  const base = computeReportKey(fixture(), DATE);
  const movedTimestamp = fixture();
  movedTimestamp.scanned_at = '2026-07-04T08:00:00Z';
  assert.equal(computeReportKey(movedTimestamp, DATE), base, 'scanned_at must not affect the key');

  const changedFinding = fixture();
  changedFinding.dimensions[1].findings[0].id = 'rate-limiting-r1-worker_worker_js_9999';
  assert.notEqual(computeReportKey(changedFinding, DATE), base, 'a different finding set must change the key');
});

test('injected HTML in prose and mustfix fields is escaped, bidi prose falls back', () => {
  const scan = fixture();
  scan.verdict_quip = '<img src=x onerror=alert(1)>';
  scan.mustfix[0].title = '<script>alert("pwn")</script>';
  scan.mustfix[0].fix = 'echo "<b>bold</b>" && rm -rf <target>';
  const { html } = renderReport(scan, template, { date: DATE });
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /&lt;script&gt;alert\(&quot;pwn&quot;\)&lt;\/script&gt;/);

  const bidi = fixture();
  bidi.verdict_handle = 'evil\u202Ehandle';
  const rendered = renderReport(bidi, template, { date: DATE });
  assert.doesNotMatch(rendered.html, /evil/, 'bidi-carrying handle must fall back to neutral copy');
});

test('sanitizeSlug matches the contract', () => {
  assert.equal(sanitizeSlug('Serena Keyitan!', 39), 'serena-keyitan');
  assert.equal(sanitizeSlug('..--weird__Name--..', 39), 'weird__name');
  assert.equal(sanitizeSlug('a'.repeat(60), 50), 'a'.repeat(50));
});

test('truncation never leaves a trailing separator (review #1)', () => {
  // 49 a's + "-bcd": strip is a no-op, slice(50) cuts mid-token to "…a-",
  // which must be stripped again so the slug never ends in "-".
  const slug = sanitizeSlug('a'.repeat(49) + '-bcd', 50);
  assert.doesNotMatch(slug, /[-.]$/, 'slug must not end in - or .');
  assert.equal(slug, 'a'.repeat(49));
});

test('an owner/repo that sanitizes to empty fails the gated publish (review #2)', () => {
  const scan = fixture();
  scan.owner = '!!!';
  assert.throws(() => computeReportKey(scan, DATE), /empty slug/);
  assert.throws(() => renderReport(scan, template, { date: DATE }), /empty slug/);
});

test('report_key is stable when same-id findings arrive in a different order (review #3)', () => {
  const mk = (order) => {
    const scan = fixture();
    const twin = [
      { id: 'dup-1', severity: 'minor', confidence: 'confirmed', evidence: 'a.ts:1 — x', rule: 'r1', fix: 'f1' },
      { id: 'dup-1', severity: 'serious', confidence: 'confirmed', evidence: 'a.ts:2 — y', rule: 'r2', fix: 'f2' },
    ];
    scan.dimensions[0].findings = order === 'ab' ? twin : [twin[1], twin[0]];
    return computeReportKey(scan, DATE);
  };
  assert.equal(mk('ab'), mk('ba'), 'input order of same-id findings must not change the key');
});

test('casing/whitespace noise in owner/repo does not perturb the key (review #5)', () => {
  const base = computeReportKey(fixture(), DATE);
  const noisy = fixture();
  // Hash basis is the SANITIZED owner/repo, so a spelling that sanitizes to the
  // same slug (added whitespace / different casing) yields the same key.
  noisy.owner = ' SerenaKeyitan ';
  assert.equal(computeReportKey(noisy, DATE), base);
});

test('bidi/control chars are stripped from non-prose fields too (review XSS #1)', () => {
  const scan = fixture();
  scan.mustfix[0].roast = 'evil\u202Eroast';       // RLO override in a non-prose field
  scan.repo = 'td\u202Doc';                          // LRO in the repo pill/title
  const { html } = renderReport(scan, template, { date: DATE });
  assert.doesNotMatch(html, /[\u202A-\u202E\u2066-\u2069]/, 'no bidi overrides survive into the page');
  assert.match(html, /evilroast/, 'the text itself remains, only the override is stripped');
});

test('validation fails loudly on a malformed report (gated publish stops early)', () => {
  const broken = fixture();
  delete broken.score;
  assert.throws(() => renderReport(broken, template, { date: DATE }), /missing numeric "score"/);

  const emptyFix = fixture();
  emptyFix.mustfix[0].verify = '';
  assert.throws(() => renderReport(emptyFix, template, { date: DATE }), /mustfix entry missing "verify"/);

  // tier feeds the report_key hash, so it is required (review #6).
  const noTier = fixture();
  delete noTier.tier;
  assert.throws(() => renderReport(noTier, template, { date: DATE }), /missing string field "tier"/);
});
