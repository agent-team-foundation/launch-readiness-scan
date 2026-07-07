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
  bidi.verdict_handle = 'evil‮handle';
  const rendered = renderReport(bidi, template, { date: DATE });
  assert.doesNotMatch(rendered.html, /evil/, 'bidi-carrying handle must fall back to neutral copy');
});

test('sanitizeSlug matches the contract', () => {
  assert.equal(sanitizeSlug('Serena Keyitan!', 39), 'serena-keyitan');
  assert.equal(sanitizeSlug('..--weird__Name--..', 39), 'weird__name');
  assert.equal(sanitizeSlug('a'.repeat(60), 50), 'a'.repeat(50));
});

test('validation fails loudly on a malformed report (gated publish stops early)', () => {
  const broken = fixture();
  delete broken.score;
  assert.throws(() => renderReport(broken, template, { date: DATE }), /missing numeric "score"/);

  const emptyFix = fixture();
  emptyFix.mustfix[0].verify = '';
  assert.throws(() => renderReport(emptyFix, template, { date: DATE }), /mustfix entry missing "verify"/);
});
