#!/usr/bin/env node
// render-report.mjs — the ONE implementation of report rendering + report_key
// derivation for the production-scan skill (SKILL.md Step 7 item 4 / Step 9.5).
//
//   node scripts/render-report.mjs <scan-report.json> [--out-dir DIR]
//                                  [--template PATH] [--date YYYYMMDD]
//
// Reads scan-report.json, fills ../report-template.html, writes
// <out-dir>/<report_key>.html and prints the report_key (and nothing else) to
// stdout — so the skill can capture it:  KEY=$(node scripts/render-report.mjs …)
//
// Why a script instead of "the agent fills the template": two of the publish
// contract's invariants are only real if they have exactly one implementation —
//   1. DETERMINISM: report_key's short-hash is sha256 over a canonical
//      serialization of the stable scan-report.json fields. Hand-rolled
//      serializations differ run to run; this file is the single source.
//   2. ESCAPING: every injected string is HTML-escaped here, plus the same
//      prose guards the website renderer applies (length caps + control/bidi
//      character ban). The scanned repo influences these strings (repo name,
//      quips quoting code), so ad-hoc interpolation would be stored XSS on
//      report.first-tree.ai.
// Substitution is SINGLE-PASS: substituted values are never re-scanned, so a
// "{{TOKEN}}" appearing inside user-influenced content is inert text.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// ── escaping + prose guards ──────────────────────────────────────────────────

export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// Mirrors the website renderer's guard (first-tree-website PR #188): a prose
// field renders only when it is a non-empty string within its cap and free of
// control / bidi-formatting codepoints; anything else falls back.
// eslint-disable-next-line no-control-regex
const FORBIDDEN_PROSE = /[\u0000-\u0009\u000B-\u001F\u007F\u202A-\u202E\u2066-\u2069]/;
export function prose(value, max) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max && !FORBIDDEN_PROSE.test(value)
    ? value
    : undefined;
}

// ── report_key (CONTRACT: report_key + sanitization) ────────────────────────

export function sanitizeSlug(raw, maxLen) {
  let s = String(raw).toLowerCase();
  s = s.replace(/[^a-z0-9._-]/g, '-');
  s = s.replace(/-+/g, '-');
  s = s.replace(/^[-.]+|[-.]+$/g, '');
  return s.slice(0, maxLen);
}

function stableFindings(scan) {
  const findings = (scan.dimensions ?? []).flatMap((d) => d.findings ?? []);
  return findings
    .map((f) => ({ id: f.id, severity: f.severity, confidence: f.confidence, evidence: f.evidence, rule: f.rule }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// short-hash = first 8 hex of sha256 over the canonical serialization of the
// STABLE fields only (repo, owner, tier, verdict, sorted findings). Excludes
// scanned_at / paths / URLs by construction — same repo + tier + findings ⇒
// same short-hash, per the contract.
export function computeShortHash(scan) {
  const canonical = JSON.stringify({
    repo: scan.repo,
    owner: scan.owner,
    tier: scan.tier,
    verdict: scan.verdict,
    findings: stableFindings(scan),
  });
  return createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 8);
}

export function computeReportKey(scan, dateYYYYMMDD) {
  const owner = sanitizeSlug(scan.owner, 39);
  const repo = sanitizeSlug(scan.repo, 50);
  let key = `${owner}-${repo}-${dateYYYYMMDD}-${computeShortHash(scan)}`;
  if (!/^[a-z0-9]/.test(key)) key = `r${key}`;
  return key;
}

function utcTodayYYYYMMDD() {
  return new Date().toISOString().slice(0, 10).replaceAll('-', '');
}

// ── scan-report.json validation (fail loudly → gated publish fails early) ───

export function validateScan(scan) {
  const fail = (msg) => { throw new Error(`scan-report.json invalid: ${msg}`); };
  if (typeof scan !== 'object' || scan === null) fail('not an object');
  for (const field of ['repo', 'owner', 'verdict']) {
    if (typeof scan[field] !== 'string' || scan[field].length === 0) fail(`missing string field "${field}"`);
  }
  if (typeof scan.score !== 'number' || scan.score < 0 || scan.score > 100) fail('missing numeric "score" (0-100)');
  if (!Array.isArray(scan.dimensions) || scan.dimensions.length === 0) fail('missing "dimensions[]"');
  if (!scan.dimensions.some((d) => typeof d.score === 'number')) fail('no dimension carries a numeric score');
  for (const d of scan.dimensions) {
    if (typeof d.name !== 'string' || d.name.length === 0) fail('dimension missing "name"');
  }
  const s = scan.summary;
  if (typeof s !== 'object' || s === null) fail('missing "summary"');
  for (const field of ['fatal', 'serious', 'minor']) {
    if (typeof s[field] !== 'number' || s[field] < 0) fail(`summary missing numeric "${field}"`);
  }
  if (!Array.isArray(scan.mustfix)) fail('missing "mustfix[]"');
  for (const f of scan.mustfix) {
    for (const field of ['tag', 'title', 'roast', 'evidence', 'cause', 'fix', 'verify']) {
      if (typeof f[field] !== 'string' || f[field].length === 0) fail(`mustfix entry missing "${field}"`);
    }
  }
  return scan;
}

// ── template filling (single-pass, unknown token = hard error) ──────────────

function fill(fragment, map) {
  return fragment.replace(/\{\{([A-Z0-9_]+)\}\}/g, (_, token) => {
    if (!(token in map)) throw new Error(`template references unknown token {{${token}}}`);
    return map[token];
  });
}

function itemTemplate(templateHtml, id) {
  const m = templateHtml.match(new RegExp(`<template id="${id}">([\\s\\S]*?)</template>`));
  if (!m) throw new Error(`report-template.html is missing <template id="${id}">`);
  return m[1].trim();
}

// ── rendering ────────────────────────────────────────────────────────────────

const SHORT_AXIS = {
  'Error Handling': 'Err', 'Tests & CI': 'Test', 'Secrets & Credentials': 'Sec',
  'Authentication & Access': 'Auth', 'Observability': 'Obs',
  'Input & Data Safety': 'Data', 'Deploy Config': 'Dep', 'Performance': 'Perf',
};

const tint = (sub) => (sub === null ? 'na' : sub >= 95 ? 'hi' : sub >= 75 ? 'mid' : 'low');

export function renderReport(scan, templateHtml, { date } = {}) {
  validateScan(scan);
  const dateYYYYMMDD = date ?? utcTodayYYYYMMDD();
  if (!/^\d{8}$/.test(dateYYYYMMDD)) throw new Error(`--date must be YYYYMMDD, got "${dateYYYYMMDD}"`);
  const key = computeReportKey(scan, dateYYYYMMDD);

  const isZH = (scan.report_lang ?? '').toLowerCase().startsWith('zh');
  const fullRepo = `${scan.owner}/${scan.repo}`;
  const score = Math.round(scan.score);

  // dims: schema order for the radar; `score` is the 0-100 subscore (null = n/a),
  // `barb` is the display status line (never the literal pass/fail words).
  const dims = scan.dimensions.map((d) => ({
    name: d.name,
    sub: typeof d.score === 'number' ? d.score : null,
    status: prose(d.barb, 200) ?? (d.status === 'n/a' ? 'N/A' : ''),
  }));
  const meanOfSubs = (() => {
    const subs = dims.map((d) => d.sub).filter((v) => v !== null);
    return Math.round(subs.reduce((a, b) => a + b, 0) / subs.length);
  })();
  if (meanOfSubs !== score) {
    console.error(`warning: stored score ${score} != mean of subscores ${meanOfSubs}; using stored (JSON is the source of truth)`);
  }

  const verdictHandle =
    prose(scan.verdict_handle, 120) ?? prose(scan.verdict, 40) ?? (isZH ? '上线体检报告' : 'Launch-readiness scan');
  const oneLiner = prose(scan.verdict_quip, 240) ?? '';
  const roastTldr = prose(scan.roast_tldr, 1000) ?? '';
  const heroProse = prose(scan.hero_prose, 1000) ?? '';
  const scanDate = typeof scan.scanned_at === 'string' && scan.scanned_at.length >= 10
    ? scan.scanned_at.slice(0, 10)
    : `${dateYYYYMMDD.slice(0, 4)}-${dateYYYYMMDD.slice(4, 6)}-${dateYYYYMMDD.slice(6, 8)}`;

  const tally = { crit: scan.summary.fatal, high: scan.summary.serious, med: scan.summary.minor };
  const sevChipDefs = [
    { label: 'Critical', n: tally.crit, cls: 'sev-crit' },
    { label: 'High', n: tally.high, cls: 'sev-high' },
    { label: 'Medium', n: tally.med, cls: 'sev-med' },
  ].filter((c) => c.n > 0);

  const tplRoast = itemTemplate(templateHtml, 'tpl-roast-block');
  const tplChip = itemTemplate(templateHtml, 'tpl-sev-chip');
  const tplHero = itemTemplate(templateHtml, 'tpl-hero-prose');
  const tplCell = itemTemplate(templateHtml, 'tpl-breakdown-cell');
  const tplFixItem = itemTemplate(templateHtml, 'tpl-mustfix-item');
  const tplFixBlock = itemTemplate(templateHtml, 'tpl-mustfix-block');
  const tplRadar = itemTemplate(templateHtml, 'tpl-radar');

  // roast block
  const hasRoast = Boolean(oneLiner || roastTldr);
  let roastBlock = '';
  if (hasRoast || sevChipDefs.length > 0) {
    const lines = hasRoast
      ? '<p class="rc-roast-h">🔥 Roast</p>' +
        (oneLiner ? `<p class="rc-roast-one">${escapeHtml(oneLiner)}</p>` : '') +
        (roastTldr ? `<p class="rc-roast-tldr">${escapeHtml(roastTldr)}</p>` : '')
      : '';
    const chips = sevChipDefs
      .map((c) => fill(tplChip, { CLS: c.cls, LABEL: escapeHtml(c.label), N: String(c.n) }))
      .join('');
    roastBlock = fill(tplRoast, {
      ROAST_LINES: lines,
      ROAST_DIVIDER: hasRoast && sevChipDefs.length > 0 ? '<div class="rc-roast-div"></div>' : '',
      SEV_CHIPS_WRAP: sevChipDefs.length > 0 ? `<div class="rc-tags">${chips}</div>` : '',
    });
  }

  // radar (K axes for the K applicable dims; n/a excluded, never radius-0)
  const plotted = dims.filter((d) => d.sub !== null);
  const K = plotted.length;
  const CX = 160, CY = 150, R = 110;
  const pt = (i, r) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / K;
    return [CX + r * Math.cos(a), CY + r * Math.sin(a)];
  };
  let radarBlock = '';
  if (K > 0) {
    const ring = (frac) => plotted.map((_, i) => pt(i, R * frac).map((v) => v.toFixed(1)).join(',')).join(' ');
    const radarPoints = plotted
      .map((d, i) => pt(i, (R * d.sub) / 100).map((v) => v.toFixed(1)).join(','))
      .join(' ');
    const axisLines = plotted
      .map((_, i) => { const [x, y] = pt(i, R); return `<line x1="160" y1="150" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" />`; })
      .join('\n      ');
    const axisLabels = plotted
      .map((d, i) => {
        const [x, y] = pt(i, R + 20);
        const label = SHORT_AXIS[d.name] ?? d.name.slice(0, 4);
        return `<text x="${x.toFixed(1)}" y="${(y + 3).toFixed(1)}">${escapeHtml(label)}</text>`;
      })
      .join('\n      ');
    radarBlock = fill(tplRadar, {
      RING50: ring(0.5), RING100: ring(1), RADAR_POINTS: radarPoints,
      AXIS_LINES: axisLines, AXIS_LABELS: axisLabels,
    });
  }

  // breakdown cells, weakest first (n/a last)
  const breakdown = [...dims].sort((a, b) => (a.sub ?? 999) - (b.sub ?? 999));
  const breakdownCells = breakdown
    .map((d) => fill(tplCell, {
      NAME: escapeHtml(d.name),
      TINT: tint(d.sub),
      SUB: d.sub === null ? '–' : String(d.sub),
      PCT: String(d.sub ?? 0),
      STATUS: escapeHtml(d.status),
    }))
    .join('\n');

  // must-fix table (omitted entirely on a clean scan)
  const hasBlockers = scan.mustfix.length > 0;
  let mustfixBlock = '';
  if (hasBlockers) {
    const rows = scan.mustfix
      .map((f) => fill(tplFixItem, {
        TAG: escapeHtml(f.tag),
        TAG_LC: escapeHtml(String(f.tag).toLowerCase()),
        TITLE: escapeHtml(f.title),
        ROAST: escapeHtml(f.roast),
        EVIDENCE: escapeHtml(f.evidence),
        CAUSE: escapeHtml(f.cause),
        FIX: escapeHtml(f.fix),
        VERIFY: escapeHtml(f.verify),
      }))
      .join('\n');
    mustfixBlock = fill(tplFixBlock, {
      BANNER_FIX: isZH ? '上线前必修' : 'Must-Fix Before Launch',
      FIX_LEAD: isZH
        ? '每条 blocker 都带证据、根因和确切修法 —— 修完再上线。'
        : 'Every blocker below comes with evidence, the root cause, and the exact fix.',
      MUSTFIX_ROWS: rows,
    });
  }

  const reaction = score >= 80
    ? { src: 'https://first-tree.ai/scan/pass-dance.webp', state: 'is-pass', gifClass: 'rc-gif-pass', w: '104', h: '186', alt: 'celebration dance' }
    : { src: 'https://first-tree.ai/scan/fail-confused.webp', state: 'is-fail', gifClass: 'rc-gif-fail', w: '498', h: '498', alt: 'confused reaction' };
  const reactionCap = score >= 80
    ? (isZH ? `${score} 分 —— 行,可以跳一个。` : `${score}/100 — okay, that earns a little dance.`)
    : (isZH ? `${score} 分 —— 我们都懂那个表情。` : `${score}/100 — yeah, that's the face.`);
  const ctaText = hasBlockers
    ? (isZH
        ? '想全修好?回到对话窗口,让 First Tree 帮你建好自己的 team —— 它的 agent 会把这些一条条修完。'
        : 'Want them all fixed? Go back to your conversation and let First Tree set up your team — its agent works through every one.')
    : (isZH
        ? '没有 blocker —— 回到对话窗口,让 First Tree 帮你一直保持可上线。'
        : 'No blockers — go back to your conversation to keep it launch-ready with First Tree.');

  const pageTitle = `${fullRepo} — Launch Readiness Report | First Tree`;
  const metaDescription = `${fullRepo} scored ${score}/100 — a brutally honest, screenshot-worthy production-readiness scan with real file:line receipts.`;
  const ogImage = `https://opengraph.githubassets.com/1/${fullRepo}`;

  const page = fill(stripItemTemplates(templateHtml), {
    LANG: isZH ? 'zh' : 'en',
    PAGE_TITLE: escapeHtml(pageTitle),
    META_DESCRIPTION: escapeHtml(metaDescription),
    OG_IMAGE: escapeHtml(ogImage),
    REPO: escapeHtml(fullRepo),
    SCORE: String(score),
    SCORE_TINT: tint(score),
    VERDICT_LINE: `🤖 ${escapeHtml(verdictHandle)}`,
    ROAST_BLOCK: roastBlock,
    FOOT_BY: isZH ? '扫描来自' : 'Scanned by',
    SCAN_DATE: escapeHtml(scanDate),
    FLANK_STATE: reaction.state,
    REACTION_SRC: reaction.src,
    REACTION_ALT: reaction.alt,
    REACTION_GIF_CLASS: reaction.gifClass,
    REACTION_W: reaction.w,
    REACTION_H: reaction.h,
    REACTION_CAP: escapeHtml(reactionCap),
    HERO_PROSE_BLOCK: heroProse ? fill(tplHero, { HERO_PROSE: escapeHtml(heroProse) }) : '',
    BANNER_SCORE: isZH ? '分数拆解' : 'Score Breakdown',
    DIM_LEAD: isZH
      ? '每个维度 0–100 分,总分是各维度的直接平均 —— 拖后腿的排在最前面。'
      : 'Each dimension is scored 0–100; the overall score is their straight average. Weakest first.',
    RADAR_BLOCK: radarBlock,
    BREAKDOWN_CELLS: breakdownCells,
    MUSTFIX_BLOCK: mustfixBlock,
    CTA_TEXT: escapeHtml(ctaText),
    SHARE_TITLE: escapeHtml(`${fullRepo} scored ${score}/100 — ${verdictHandle}`),
    SHARE_TEXT: escapeHtml(`${fullRepo}: ${score}/100 on First Tree's launch-readiness scan.${oneLiner ? ` ${oneLiner}` : ''}`),
    SHARE_LABEL: isZH ? '分享这份吐槽' : 'Share this roast',
  });

  return { html: page, key };
}

// The <template id="tpl-*"> blocks are authoring-time item templates — inert in
// a browser, but dead weight in the published object. Strip them.
function stripItemTemplates(templateHtml) {
  return templateHtml.replace(/<template id="tpl-[a-z-]+">[\s\S]*?<\/template>\n?/g, '');
}

// ── CLI ──────────────────────────────────────────────────────────────────────

function main(argv) {
  const args = [...argv];
  const positional = [];
  const opts = {};
  while (args.length > 0) {
    const a = args.shift();
    if (a === '--out-dir') opts.outDir = args.shift();
    else if (a === '--template') opts.template = args.shift();
    else if (a === '--date') opts.date = args.shift();
    else positional.push(a);
  }
  const jsonPath = positional[0];
  if (!jsonPath) {
    console.error('usage: node render-report.mjs <scan-report.json> [--out-dir DIR] [--template PATH] [--date YYYYMMDD]');
    process.exit(1);
  }

  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const templatePath = resolve(opts.template ?? join(scriptDir, '..', 'report-template.html'));
  const outDir = resolve(opts.outDir ?? dirname(resolve(jsonPath)));

  const scan = JSON.parse(readFileSync(resolve(jsonPath), 'utf8'));
  const templateHtml = readFileSync(templatePath, 'utf8');
  const { html, key } = renderReport(scan, templateHtml, { date: opts.date });

  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, `${key}.html`);
  writeFileSync(outPath, html, 'utf8');
  console.error(`rendered ${outPath} (${Buffer.byteLength(html, 'utf8')} bytes)`);
  console.log(key);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(String(err instanceof Error ? err.message : err));
    process.exit(1);
  }
}
