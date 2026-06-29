// first-tree-scan Worker — hosts production-scan reports at an unguessable URL.
//
// Bindings (wrangler.toml):
//   REPORTS — R2 bucket (key: reports/<id>/report.json)
//   RL      — KV namespace, used ONLY for the per-IP write rate limiter
//             (NOT a report index; reports are read by direct id from R2).
// Secret:
//   SCAN_UPLOAD_TOKEN — shared bearer token for POST /api/report (set via
//                       `wrangler secret put SCAN_UPLOAD_TOKEN`).
//
// Design notes:
//   - Reads are O(1): GET /r/<id> serves a static card; the browser then
//     fetches GET /api/report/<id>.json — one R2 GET, no list, no index. This
//     is why link count (hundreds of thousands+) costs nothing in latency.
//   - Reports are immutable by id; every scan publishes a fresh id.
//   - The report JSON carries BOUNDED evidence only (no raw secret values) —
//     that invariant is enforced upstream where findings are built, so the
//     hosted copy is byte-identical and equally safe.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization',
};

// Eat our own dogfood: the scan flags missing security headers as a finding,
// so every HTML/JSON response this Worker serves must set them.
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'",
};

// Per-IP write rate limit on POST /api/report.
const RL_MAX = 2; // max publishes
const RL_WINDOW = 600; // per this many seconds (→ 2 reports per IP per 10 minutes)

function json(obj, init = {}) {
  return new Response(JSON.stringify(obj), {
    status: init.status || 200,
    headers: { 'Content-Type': 'application/json', ...CORS, ...SEC_HEADERS, ...(init.headers || {}) },
  });
}
function html(body, init = {}) {
  return new Response(body, {
    status: init.status || 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', ...SEC_HEADERS, ...(init.headers || {}) },
  });
}

function newReportId() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
function isValidId(id) {
  return /^[a-f0-9]{32}$/.test(id);
}

function requireUploadAuth(req, env) {
  const auth = req.headers.get('authorization') || '';
  const m = auth.match(/^Bearer\s+(.+)$/);
  if (!m || !env.SCAN_UPLOAD_TOKEN || m[1] !== env.SCAN_UPLOAD_TOKEN) {
    return json({ error: 'unauthorized' }, { status: 401 });
  }
  return null;
}

// Per-IP fixed-window counter in KV. Best-effort: if KV is unavailable we fail
// OPEN (allow) rather than break publishing — the token is still required.
async function rateLimited(req, env) {
  if (!env.RL) return false;
  const ip = req.headers.get('cf-connecting-ip') || 'unknown';
  const window = Math.floor(Date.now() / 1000 / RL_WINDOW);
  const key = `rl:${ip}:${window}`;
  try {
    const n = parseInt((await env.RL.get(key)) || '0', 10);
    if (n >= RL_MAX) return true;
    // TTL slightly longer than the window so the key self-cleans.
    await env.RL.put(key, String(n + 1), { expirationTtl: RL_WINDOW * 2 });
    return false;
  } catch {
    return false;
  }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;
    // Treat HEAD as GET for routing (we let the platform drop the body); this
    // keeps health checks / link previews that use HEAD from getting a 404.
    const method = req.method === 'HEAD' ? 'GET' : req.method;

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    // Health.
    if (p === '/api/ping' && method === 'GET') {
      return json({ ok: true, service: 'first-tree-scan' });
    }

    // Publish a report (token-gated + rate-limited).
    if (p === '/api/report' && method === 'POST') {
      const unauth = requireUploadAuth(req, env);
      if (unauth) return unauth;
      if (await rateLimited(req, env)) {
        return json({ error: 'rate_limited', retry_after: RL_WINDOW }, { status: 429, headers: { 'Retry-After': String(RL_WINDOW) } });
      }
      let body;
      try {
        body = await req.json();
      } catch {
        return json({ error: 'invalid_json' }, { status: 400 });
      }
      // Shallow contract check — the closed schema is owned upstream; the
      // Worker only confirms it's a scan report, it does not re-validate fields.
      if (!body || body.version !== '1' || typeof body.verdict !== 'string' || !Array.isArray(body.verticals) || !body.summary) {
        return json({ error: 'not_a_scan_report' }, { status: 400 });
      }
      let id = newReportId();
      // Collision check (astronomically rare); regenerate once if needed.
      if (await env.REPORTS.head(`reports/${id}/report.json`)) id = newReportId();
      const key = `reports/${id}/report.json`;
      await env.REPORTS.put(key, JSON.stringify(body), {
        httpMetadata: { contentType: 'application/json' },
      });
      // Verify the write landed (R2 can silently drop — defense in depth).
      if (!(await env.REPORTS.head(key))) {
        return json({ error: 'store_failed' }, { status: 502 });
      }
      return json({ id, url: `/r/${id}` });
    }

    // Public read of a report's JSON by unguessable id.
    const jsonMatch = p.match(/^\/api\/report\/([a-f0-9]{32})\.json$/);
    if (jsonMatch && method === 'GET') {
      const id = jsonMatch[1];
      const obj = await env.REPORTS.get(`reports/${id}/report.json`);
      if (!obj) return json({ error: 'not_found' }, { status: 404 });
      return new Response(obj.body, {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=300',
          ...CORS,
          ...SEC_HEADERS,
        },
      });
    }

    // The card JS (same-origin so CSP can stay script-src 'self').
    if (p === '/r/card.js' && method === 'GET') {
      return new Response(CARD_JS, {
        status: 200,
        headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=3600', ...SEC_HEADERS },
      });
    }

    // The report card (static shell; renders client-side from the JSON).
    const rMatch = p.match(/^\/r\/([a-f0-9]{32})$/);
    if (rMatch && method === 'GET') {
      const id = rMatch[1];
      // 404 cleanly for unknown ids rather than rendering an empty shell.
      if (!(await env.REPORTS.head(`reports/${id}/report.json`))) {
        return html(notFoundHtml(), { status: 404 });
      }
      return html(cardHtml());
    }

    if (p === '/' && method === 'GET') {
      return html(landingHtml());
    }

    return json({ error: 'not_found' }, { status: 404 });
  },
};

function landingHtml() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>first-tree-scan</title></head>
<body style="font-family:system-ui;max-width:40rem;margin:4rem auto;padding:0 1rem;color:#1a1a1a">
<h1>first-tree-scan</h1>
<p>Hosts <strong>production-readiness scan reports</strong> at an unguessable link.
Reports are published by the <code>production-scan</code> Claude Code skill.</p>
<p style="color:#666">A value surface for <a href="https://first-tree.ai">first-tree.ai</a>.</p>
</body></html>`;
}

function notFoundHtml() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Report not found</title></head>
<body style="font-family:system-ui;max-width:40rem;margin:4rem auto;padding:0 1rem;color:#1a1a1a">
<h1>Report not found</h1>
<p>This scan report doesn't exist (or the link is mistyped). Each scan publishes a fresh link.</p>
</body></html>`;
}

// The card shell — all dynamic content is rendered by /r/card.js via textContent
// (never innerHTML), so the strict CSP holds and findings text can't inject.
function cardHtml() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Production-readiness scan</title>
<style>
  :root{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1a1a1a}
  body{max-width:52rem;margin:0 auto;padding:1.5rem 1rem 4rem;background:#fafafa}
  .band{border-radius:14px;padding:1.5rem;color:#fff;margin-bottom:1.5rem}
  .band h1{margin:0 0 .25rem;font-size:1.6rem}
  .band .tier{opacity:.9;font-size:.95rem}
  .band .reason{margin:.6rem 0 0;font-size:.95rem;opacity:.95}
  .v-donot{background:#b91c1c}.v-notyet{background:#b45309}
  .v-almost{background:#1d4ed8}.v-ready{background:#15803d}.v-unknown{background:#444}
  .cards{display:flex;gap:.75rem;flex-wrap:wrap;margin-bottom:1.5rem}
  .card{flex:1;min-width:5.5rem;background:#fff;border:1px solid #eee;border-radius:10px;padding:.75rem;text-align:center}
  .card .n{font-size:1.5rem;font-weight:700}.card .l{font-size:.78rem;color:#666;text-transform:uppercase;letter-spacing:.03em}
  .n-fatal{color:#b91c1c}.n-serious{color:#b45309}.n-minor{color:#666}.n-na{color:#999}
  h2{font-size:1.05rem;margin:1.5rem 0 .6rem}
  .finding{background:#fff;border:1px solid #eee;border-left:4px solid #ccc;border-radius:8px;padding:.8rem 1rem;margin-bottom:.7rem}
  .finding.sev-fatal{border-left-color:#b91c1c}.finding.sev-serious{border-left-color:#b45309}.finding.sev-minor{border-left-color:#bbb}
  .badge{display:inline-block;font-size:.7rem;font-weight:700;text-transform:uppercase;padding:.1rem .45rem;border-radius:4px;margin-right:.4rem}
  .b-fatal{background:#fee2e2;color:#b91c1c}.b-serious{background:#fef3c7;color:#b45309}.b-minor{background:#eee;color:#555}
  .conf{font-size:.72rem;color:#888;margin-left:.3rem}
  .ev{font-family:ui-monospace,Menlo,monospace;font-size:.82rem;color:#333;margin:.4rem 0;word-break:break-word}
  .fix{font-size:.88rem;color:#444}.fix strong{color:#15803d}
  .verticals{display:grid;grid-template-columns:repeat(auto-fill,minmax(9rem,1fr));gap:.6rem}
  .vt{background:#fff;border:1px solid #eee;border-radius:8px;padding:.55rem .7rem;font-size:.85rem}
  .vt .st{font-weight:700}.st-pass{color:#15803d}.st-fail{color:#b45309}.st-na{color:#999}
  .meta{color:#888;font-size:.8rem;margin-top:2rem}
  details summary{cursor:pointer;color:#555;font-size:.9rem;margin:.5rem 0}
  .err{background:#fee2e2;color:#b91c1c;padding:1rem;border-radius:8px}
</style></head>
<body>
<div id="root"><p style="color:#888">Loading report…</p></div>
<p class="meta">Rendered from a bounded-evidence scan report · <a href="https://first-tree.ai">first-tree.ai</a></p>
<script src="/r/card.js"></script>
</body></html>`;
}

// Served at /r/card.js (same-origin → CSP script-src 'self'). Renders everything
// with textContent / DOM nodes; no innerHTML, so evidence text can't inject.
const CARD_JS = `(function(){
  var root=document.getElementById('root');
  function el(tag,cls,txt){var e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e;}
  function vClass(v){var k=(v||'').toLowerCase();
    if(k.indexOf('do not')===0)return'v-donot';if(k.indexOf('not yet')===0)return'v-notyet';
    if(k.indexOf('almost')===0)return'v-almost';if(k.indexOf('ready')===0)return'v-ready';return'v-unknown';}
  function render(d){
    root.textContent='';
    var band=el('div','band '+vClass(d.verdict));
    band.appendChild(el('h1',null,d.verdict||'Unknown'));
    band.appendChild(el('div','tier',(d.repo?d.repo+' · ':'')+'judged at '+(d.tier||'?')+' level'));
    if(d.verdict_reason)band.appendChild(el('p','reason',d.verdict_reason));
    root.appendChild(band);
    var s=d.summary||{};var cards=el('div','cards');
    [['fatal','Fatal','n-fatal'],['serious','Serious','n-serious'],['minor','Minor','n-minor'],['n_a','N/A','n-na']].forEach(function(c){
      var card=el('div','card');card.appendChild(el('div','n '+c[2],String(s[c[0]]!=null?s[c[0]]:0)));
      card.appendChild(el('div','l',c[1]));cards.appendChild(card);});
    root.appendChild(cards);
    var findings=[];(d.verticals||[]).forEach(function(v){(v.findings||[]).forEach(function(f){findings.push(f);});});
    var mustfix=findings.filter(function(f){return f.severity==='fatal'||f.severity==='serious';});
    var minors=findings.filter(function(f){return f.severity==='minor';});
    if(mustfix.length){root.appendChild(el('h2',null,'Must fix before launch'));mustfix.forEach(function(f){root.appendChild(finding(f));});}
    if(minors.length){var det=el('details');det.appendChild(el('summary',null,'Minor items ('+minors.length+')'));
      minors.forEach(function(f){det.appendChild(finding(f));});var h=el('h2',null,'Also noted');root.appendChild(h);root.appendChild(det);}
    root.appendChild(el('h2',null,'By area'));
    var vg=el('div','verticals');(d.verticals||[]).forEach(function(v){
      var vt=el('div','vt');var st=(v.status||'').toLowerCase();
      var cls=st==='pass'?'st-pass':st==='n/a'?'st-na':'st-fail';
      var line=el('div');line.appendChild(el('span','st '+cls,(v.status||'?').toUpperCase()+' '));
      line.appendChild(document.createTextNode(' '+(v.key||'')));vt.appendChild(line);
      if(v.status==='n/a'&&v.n_a_reason)vt.appendChild(el('div','conf',v.n_a_reason));vg.appendChild(vt);});
    root.appendChild(vg);
  }
  function finding(f){
    var c=el('div','finding sev-'+(f.severity||'minor'));
    var head=el('div');var b=el('span','badge b-'+(f.severity||'minor'),f.severity||'');head.appendChild(b);
    if(f.rule)head.appendChild(document.createTextNode(f.rule));
    if(f.confidence)head.appendChild(el('span','conf','['+f.confidence+']'));c.appendChild(head);
    if(f.evidence)c.appendChild(el('div','ev',f.evidence));
    if(f.fix){var fx=el('div','fix');fx.appendChild(el('strong',null,'Fix: '));fx.appendChild(document.createTextNode(f.fix));c.appendChild(fx);}
    return c;
  }
  var jsonUrl=location.pathname.replace('/r/','/api/report/')+'.json';
  fetch(jsonUrl).then(function(r){if(!r.ok)throw new Error('HTTP '+r.status);return r.json();})
    .then(render)
    .catch(function(e){root.textContent='';root.appendChild(el('div','err','Could not load this report: '+e.message));});
})();`;
