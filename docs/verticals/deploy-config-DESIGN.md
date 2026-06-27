# Vertical module design — Deploy & config (`deploy-config`)

Status: FINALIZED (round 1 folded — Claude `revise`, Codex `reject`; round 2 re-review — both `no issues`, see §Review fold)
Date: 2026-06-26
Contract: `references/_TEMPLATE.md` (5 sections, in order). Meta rules: `docs/DESIGN.md`. Tiers: `references/tiers.md`.

## Scope & research disposition

Vertical scope: prod/dev env split, debug/verbose off in prod, no hardcoded config, build step, CORS shape, missing/ineffective security headers, plus a few statically-provable image-hardening wins. **Applies if it deploys.**

Research verdict: **recommendation = adapt, coverage = partial.** We do not shell out to any OSS tool; we **reuse their rule patterns as LLM detection cues** and **reuse their check-IDs as local cross-reference labels** (NOT as authority — see the upstream-ID note below). Specifically:

- **Semgrep flask/django/express rulesets** → adapted as detection cues for `debug=True`, Django `DEBUG=True`, CORS reflected-origin+credentials, missing `helmet()`.
- **Bandit checks** → adapted as cues, with **local check IDs** of our own; we cite the Bandit/CWE id only for the exact-match semantics (e.g. our debug rule corresponds to B201/CWE-94). We do NOT attach a Bandit id to a broader conclusion than Bandit itself draws (review fold: Codex minor).
- **ESLint `n/no-process-env`** → the framing "env access should be centralized" informs the prod/dev-split signal — but only as a *positive-trigger* signal (inconsistent branching / committed env-specific literals), NOT as "absence of `process.env` proves no split" (review fold: both reviewers, fatal/serious).
- **Checkov / KICS Dockerfile + compose patterns** → cues for the build-step / image checks (dev server as prod CMD) AND the newly-added image-hardening checks (runs-as-root / no `USER`, `:latest` base).
- **Security-header CLIs (shcheck / humble / DrHEADer) → NOT reused.** They probe a live URL; a static skill cannot. This is the genuine gap this module fills at the source level (is the middleware registered, with effective values, before the routes?). Consequence under the honesty rule: header findings are `needs-check`, **capped at serious**.

Differentiation vs the vibe-check twin: single-agent, fast, a focused rubric with an explicit applicability gate and an **entrypoint-reachability gate** (we do not call a source match "prod" unless it is reachable from an effective deployment entrypoint). Defers hardcoded-**secret** detection to the secrets module and owns hardcoded non-secret **config** only.

---

## 0. Effective-entrypoint & reachability gate (applies to every `provable` cell)

The honesty rule is not just "static read = provable". A static match is `provable`/`confirmed` **only when it is reachable from the effective production entrypoint** (review fold: Codex fatal #1, fatal "`debug=True` in `__main__`"). Resolve the entrypoint, cheaply, in this precedence and stop at the first hit:

1. Container/PaaS run command: Dockerfile `CMD`/`ENTRYPOINT`, compose `command`, k8s `command`/`args`, Procfile/`fly.toml`/`render.yaml`/`app.yaml` start command. Resolve `npm start`/`yarn start` one hop into the matching `package.json` script (e.g. `start` → `next start`); resolve a wrapper shell script one hop if trivially readable.
2. WSGI/ASGI app target (`gunicorn app:app`, `uvicorn main:app`) → the module it names.
3. Framework convention entry (`manage.py` + `DJANGO_SETTINGS_MODULE`, Next `app/`/`pages/`, `main.py`).

Rules:
- A `debug=True` / `app.run(...)` inside an `if __name__ == "__main__":` block is **NOT** the prod entrypoint when Gunicorn/uvicorn imports the app object — that `app.run` never executes in prod. Such a hit is `needs-check` ("runs only via `python app.py`; confirm your prod command"), **not** provable-fatal.
- A literal that IS on the resolved entrypoint path (e.g. `app.debug = True` at module top-level imported by the WSGI target, or `DEBUG = True` in the settings module named by `DJANGO_SETTINGS_MODULE`) is `provable`.
- If the entrypoint cannot be resolved → affected findings are `needs-check`, never silently dropped and never provable-fatal.

This gate is referenced by Sections 2.A, 2.D, 2.E below rather than repeated.

---

## 1. Applies when

**Applies when** the repo has any deploy or run surface — it ships somewhere, not a pure library or never-deployed script.

**Two distinct signal kinds (review fold: Claude minor — "imported AND used" doesn't fit config files):**

- **Deploy/config FILES are signals by presence.** They are not imported code, so the contract's "imported AND used" test does not apply to them. Mere presence of `Dockerfile`, `docker-compose.yml`/`compose.yaml`, `vercel.json`, `netlify.toml`, `fly.toml`, `render.yaml`, `Procfile`, `app.yaml`, `railway.json`, k8s/Helm manifests (`*.yaml` with `kind: Deployment`/`Pod`/`CronJob`), `*.tf` with a compute/app resource, `systemd` unit, `nginx`/`apache` site config, `firebase.json`, Azure Static Web Apps config → the vertical applies. (A present-but-unreferenced Dockerfile counts.)
- **Framework signals require import + boot** (the contract's import+used rule): Flask/Django/FastAPI/Starlette, Express/Fastify/Nest, Next/Nuxt/Remix, Rails, etc., imported AND referenced (route/decorator/`app.use`/`createServer`).
- A `start`/`build` script in `package.json` (or equivalent) that produces or serves a deployed artifact.

**Supported deploy manifests (enumerated, review fold: Codex serious "K8s/Helm/ECS/Cloud Run/systemd/nginx not covered"):** Docker / compose, Vercel, Netlify, Fly, Render, Heroku/Procfile, Railway, App Engine (`app.yaml`), Kubernetes + Helm (`templates/*.yaml`, `values.yaml`), ECS task defs (`*taskdef*.json` with `containerDefinitions`), Cloud Run (`service.yaml`), systemd units, nginx/apache server blocks, Firebase, Azure SWA. Precedence for the entrypoint gate is Section 0. Manifests not in this list → scan best-effort, mark unresolved findings `needs-check` with the coverage note `Deploy-manifest coverage: limited — <type> not mechanically modeled.`

**Sub-gate for CORS:** the CORS check applies only when a **browser-facing HTTP server is present and used**. "Used" test (review fold: Claude minor — define "used"): a **route handler or middleware/CORS registration exists** (`app.get/post`, `@app.route`, `app.use(...)`, `add_middleware(CORSMiddleware...)`, a Next/Nuxt API route, gateway-level CORS in a manifest) — regardless of whether a `.listen()`/server-boot line is statically found (it may live in a separate WSGI/ASGI/entry module). Do **not** N/A a real API just because `.listen()` wasn't located.

**Sub-gate for security headers (review fold: Codex serious "static sites still need CSP"):** gate **per header and per served-document type**, not by server ownership.
- HTML is served (a framework app, OR a static-site build/`index.html`, OR a CDN/`next.config`/`vercel.json`/`netlify.toml` `headers` block) → CSP / `X-Frame-Options` / `X-Content-Type-Options` / `Referrer-Policy` are in scope **even for static-only sites** (a static SPA still benefits from CSP and clickjacking protection).
- HTTPS is expected (any prod deploy) → HSTS is in scope.
- API-only JSON server (no HTML) → CSP is N/A for that surface; `X-Content-Type-Options: nosniff` and HSTS still in scope.

**N/A wording (whole vertical):**
`N/A — No deploy or runtime surface detected (library / never-deployed script); deploy & config not applicable.`

**N/A wording (CORS sub-check only):**
`N/A — No browser-facing HTTP server detected; CORS check not applicable.`

**Ambiguous case** (Express imported but no `.listen()` AND no route/middleware found; Dockerfile present but entrypoint unresolved): vertical **applies**, affected findings `needs-check`.

---

## 2. What to look for

Each pattern is tagged `provable` (confirmable from a static read AND reachable per Section 0 → may be `fatal`) or `needs-check` (depends on runtime / platform dashboard / topology / values outside the repo → "likely / couldn't verify — check X", **capped at serious**). Every pattern has a **canonical check ID** so a single underlying fact never produces two rows (review fold: Codex serious "`0.0.0.0` triggers two rows — define dedup"). Search method is given per pattern; scopes/exclusions are defined once at the end of this section.

### A. Debug / verbose mode on in prod  (`DC-DEBUG`)
- **`provable`** (`DC-DEBUG`, B201/CWE-94 semantics) — an **unconditional literal-True that is the runtime value on the resolved entrypoint** (Section 0):
  - Flask: `app.run(..., debug=True)` **only when that `app.run` is the entrypoint** (not behind `__main__` while Gunicorn imports the app); `app.debug = True`; `app.config['DEBUG'] = True`; `app.config.update(DEBUG=True)` (review fold: Claude serious — these were missing).
  - FastAPI/Starlette: `FastAPI(debug=True)`, `Starlette(debug=True)` (review fold: Claude/Codex serious — missing).
  - Django: `DEBUG = True` literal with no env read, in the settings module named by `DJANGO_SETTINGS_MODULE` (or, if unresolved, in any `*settings*.py` / `settings/` package file — glob the whole package, not just `settings.py`; review fold: Claude serious). Django `DEBUG=True` is **information disclosure** (SECRET_KEY + full env on the error page), distinct from Flask's interactive-debugger **RCE** — keep them separate severities (review fold: Codex serious "conflated").
- **`provable` default-True env branch** (`DC-DEBUG`) — an env read that defaults to debug-on when unset: `os.getenv('DEBUG', True)`, `os.environ.get('DEBUG', 'True')`, `config('DEBUG', default=True)`, `... or True`, or a truthy-by-default comparison like `os.getenv('DEBUG') != 'False'` (True when unset). Unset-in-prod ⇒ debug on (review fold: Claude serious — the dangerous default-True branch was missing).
- **`needs-check`** (`DC-DEBUG`, capped serious) — debug from a committed env/config file or platform dashboard: `FLASK_DEBUG=1`/`true`, `DEBUG=1` in a committed `.env`/`.env.development`/compose/k8s env, `--debug`/`--reload` not on the resolved entrypoint, or any env read with a **safe/False/no default**. A committed dev dotenv is overwhelmingly NOT the prod value — prod overrides it (review fold: BOTH reviewers, serious "`FLASK_DEBUG=1` provable-fatal is a false-positive trap"). Report which file/dashboard to confirm.
- **`provable`/`needs-check` dev-server reload** — `uvicorn --reload`, `flask run`, `next dev`, `nodemon` **as the resolved entrypoint** is a `DC-DEVSERVER` finding (Section D), not a debug finding — avoid double-count.

Note: **bind-all-interfaces (`0.0.0.0`) is NOT a debug or standalone finding.** `0.0.0.0` is REQUIRED inside almost every container/PaaS (Docker, Fly, Render, Heroku, k8s) to receive proxied traffic — a static regex cannot establish it is the externally-exposed surface vs. behind a proxy (review fold: BOTH reviewers, fatal). We mention `0.0.0.0` **only as a corroborating detail when it co-occurs with `debug=True` in the same `app.run(...)`** (Example 1), never as its own provable-serious row. The former B104 row is removed.

### B. Prod/dev env split (structural)  (`DC-ENVSPLIT`)
The old "env never read anywhere → provable-serious" is **removed** — it inverts the honesty rule (asserting a runtime negative from source absence) and false-positives on static frontends, IaC-configured apps, Next+Vercel, and secret-manager/mounted-file config (review fold: BOTH reviewers, serious). Replaced with **positive triggers only**:
- **`provable`** (`DC-ENVSPLIT-LITERAL`) — a single **committed config file hardcodes environment-specific values with no env read, in a server-side app** (e.g. a `config.py`/`config.js` with a production DB host literal and no `os.environ`/`process.env` anywhere near it), OR the app **branches on environment inconsistently** (a hardcoded prod value sitting next to a dev one). This is a positive defect, not an absence.
- **`provable`** (`DC-ENV-COMMITTED`) — a tracked `.env` whose **loaded** values are environment-specific config baked into the repo (config-not-templated defect). Evaluate the tracked `.env` **independently of whether a `.env.example` exists** — a risky tracked `.env` is risky even with a template present (review fold: Codex serious "requiring no `.env.example` misses tracked `.env`"). Define "real-looking" mechanically (see the value-class definition at section end), not "looks real" (review fold: Codex serious "non-mechanical"). Secret *values* → secrets module; here we flag the structural config-not-templated defect only.
- **`needs-check`** (`DC-ENVSPLIT`, capped minor) — `process.env`/`os.environ` simply not found across source. At most a minor "couldn't find env-based config — verify your platform injects it". **Explicitly N/A for static-only frontends** (Vite/CRA build, env injected at build time) — do not flag (review fold: BOTH).
- **`needs-check`** (`DC-ENVSPLIT-PARTIAL`, capped serious) — env IS read but only for innocuous keys (e.g. only `PORT`) while security-sensitive settings stay shared/hardcoded; inspect the relevant settings individually rather than letting any env read suppress the finding (review fold: Codex serious "any env read suppresses").

### C. Hardcoded config (non-secret)  (`DC-HARDCODE`)
- **`provable`** (`DC-HARDCODE-PATH`) — an **absolute developer path** baked into application source: `/Users/<name>/...`, `C:\Users\...`, `/home/<name>/...`. This is the genuinely high-confidence subset — keep provable.
- **`needs-check`** (`DC-HARDCODE-HOST`, capped serious) — a host/URL/port literal used as the value with **NO adjacent env read on the same logical assignment**. Detect parsed URLs/IPs, not just literal `localhost`: `localhost`, `127.0.0.1`, private IPs (`10.`/`192.168.`/`172.16-31.`), `.local`, `host.docker.internal`, a staging/dev hostname, a hardcoded port, and assembled URLs (constant-propagate one hop) (review fold: Codex serious "literal regex misses private IPs/.local/assembled URLs"). **Exclude env-gated fallbacks** — `process.env.API || 'http://localhost:3000'`, `os.getenv('URL', 'localhost')`, `env(...) ?? '...'` are minor/needs-check at most, not the high-signal case (review fold: Claude serious — fallbacks are legitimate). Only the **ungated literal as the sole value** is the real defect; bare `localhost` with a fallback is demoted to minor.
- `0.0.0.0` is **dropped from this list** to avoid double-counting with the (removed) B104 — single canonical handling only (review fold: Codex serious "`0.0.0.0` triggers both rows").

### D. Build step / image entrypoint  (`DC-DEVSERVER`, `DC-NODEENV`, `DC-BUILD`, `DC-IMAGE-*`)
- **`provable`** (`DC-DEVSERVER`) — a **dev server as the resolved prod entrypoint** (Section 0): `flask run`, `npm run dev`/`yarn dev`, `next dev`, `vite` (dev), `nodemon`, `python manage.py runserver`, `uvicorn --reload`, `rails server` in dev mode. Resolve aliases and nested scripts: `npm start` → the `start` script → `next dev` is a finding; compose `command` overrides, k8s `command`/`args` (review fold: BOTH "exact cues miss `npm start`→`next dev`, compose/k8s overrides"). Reserve **fatal** for a confirmed dev *debugger* server (Flask/Werkzeug dev server, `--reload` exposing the reloader) — a plain dev server that is merely unoptimized/single-process is serious, not fatal (review fold: Codex serious "every dev server fatal despite many being reliability not RCE").
- **`needs-check`** (`DC-NODEENV`, capped serious) — `NODE_ENV` not explicitly `production`. Most managed hosts (Vercel, Netlify, Heroku, Render) default it to production, and `npm ci --omit=dev`/`npm start` conventions imply it — absence from committed config does NOT mean not-production at runtime (review fold: BOTH reviewers, minor/serious "NODE_ENV default"). Wording: "no explicit `NODE_ENV=production` in committed config — most hosts default to production; verify yours does." Only raise to serious at Scale when there is **also** a positive signal it runs non-prod (e.g. dev deps required at runtime).
- **`needs-check`** (`DC-BUILD`, capped serious) — a build step is expected (TS/JSX/bundler present) but no `build` script / build stage found; the platform may auto-build (Vercel/Netlify).
- **`provable`** (`DC-IMAGE-ROOT`) — **Docker image runs as root**: no `USER` directive in the Dockerfile (and no `securityContext.runAsNonRoot` in the k8s manifest). Classic Checkov/KICS finding the doc already cites tooling for — a free win (review fold: Claude minor "Docker runs-as-root omitted").
- **`needs-check`** (`DC-IMAGE-TAG`, capped minor) — `:latest` / unpinned base image (`FROM node` with no tag) — reproducibility/supply-chain (review fold: Claude minor).
- **`provable`** (`DC-SOURCEMAP`) — source maps / unminified bundles shipped to prod by **config flag** (not `.map`-file presence, which is gitignored/build-local): `productionBrowserSourceMaps: true` (Next), `devtool: 'eval-source-map'`/`'source-map'` in a prod webpack config, `sourcemap: true` in a prod Vite/Rollup build (review fold: Claude/Codex "source-maps missing").
- **`provable`** (`DC-LOGLEVEL`) — a **hardcoded verbose log level** as the value: `level: 'debug'`/`'trace'`, `logging.basicConfig(level=logging.DEBUG)`, `LOG_LEVEL = 'debug'` literal with no env read. The title says "debug/verbose" but only debug-mode was covered (review fold: Claude minor "verbose log level missing").

### E. CORS shape  (`DC-CORS-PUBLIC`, `DC-CORS-CREDS`)  *(sub-gated, browser-facing server only)*
Split into two finding types — they are NOT the same risk (review fold: BOTH reviewers, serious/fatal — the central CORS correction):

- **`DC-CORS-PUBLIC` (`needs-check`/minor)** — wildcard or no-origin **WITHOUT credentials**: Express `cors()` with no options, `cors({origin:'*'})`, Flask `CORS(app)`/`origins="*"`, `Access-Control-Allow-Origin: *` with no `Access-Control-Allow-Credentials: true`. The browser treats this as a public, non-credentialed API — **frequently intentional and safe**. Minor/needs-check, never serious by default; only raise if it co-occurs with evidence the responses are sensitive/authenticated.
- **`DC-CORS-CREDS` (`provable`/serious, CWE-942)** — the genuinely exploitable shape: **reflected/echoed origin WITH credentials**. `cors({ origin: true, credentials: true })`, an origin-reflecting function (`origin: (o, cb) => cb(null, true)` / echoes `req.headers.origin`), `origin: /regex/`, `origin: <array>` with `credentials: true`, Flask-CORS `supports_credentials=True` with a reflecting/permissive origin, or manual `Access-Control-Allow-Origin: <echo of request Origin>` + `Allow-Credentials: true`. This reflects the caller's origin AND allows credentials → any site makes authenticated cross-origin requests. Also flag the unsafe-allowlist shapes: `null` origin allowed, regex `.*`, suffix/substring origin checks (`origin.endsWith('example.com')` matches `evil-example.com`) (review fold: Codex serious "misses reflected/null/regex/suffix checks").
- **NOT a finding (correct the calibration):** `origin: "*"` **with** `credentials: true` is **browser-rejected and INERT** — every browser refuses to send credentials when ACAO is literal `*`, so the request fails CORS. Downgrade literal-`*`+credentials to **minor** (broken config, not exploitable) and never call it "the worst CORS shape" (review fold: BOTH reviewers, serious — the example mis-taught the opposite of reality).
- **`needs-check`** (`DC-CORS-CREDS`) — origin from an env var / allowlist function whose contents are external: "allowlist is dynamic — verify it isn't reflecting/`*` in prod."
- Validate **effective config across app and gateway** (a manifest-level / API-gateway CORS counts as the registration); route-specific policies counted per route.

### F. Missing / ineffective security headers  (`DC-HEADERS`)  *(always `needs-check`, capped serious)*
- **`needs-check`** (`DC-HEADERS`) — for each in-scope header (per the Section-1 per-header/per-document-type gate), check for a **registered AND effective** source-level setter, not just a name (review fold: Codex serious "presence of helmet() can hide disabled values / late registration / route gaps"):
  - **Required set by context:** HTML-serving → CSP, `X-Frame-Options` (or CSP `frame-ancestors`), `X-Content-Type-Options: nosniff`, `Referrer-Policy`; HTTPS → HSTS (`Strict-Transport-Security` / Django `SECURE_HSTS_SECONDS`>0 + `SECURE_SSL_REDIRECT`); API JSON → `nosniff` + HSTS.
  - **Effective-value checks:** `helmet({ contentSecurityPolicy: false })` or `helmet()` registered **after** the routes (middleware ordering) → headers NOT applied → still a finding. A setting name present but set to a disabled/empty value (`SECURE_HSTS_SECONDS = 0`, `CSP_DEFAULT_SRC` unset) → finding. Validate ordering and route coverage where cheaply resolvable; where not, say so.
  - Sources counted: Express `helmet()`/manual `res.setHeader`, Django `SECURE_*`/`django-csp`, FastAPI middleware, `next.config` / `vercel.json` / `netlify.toml` `headers` block, nginx `add_header`, CDN config.
- **Always `needs-check`** — we prove source doesn't register/effectively-apply a header, but a CDN/proxy/platform may add it at the edge (the OSS header CLIs' gap; we can't probe the live response). Wording: "no effective `<header>` setter found in source — verify your deploy/CDN sets it."

### Scopes, exclusions & value classes (defined once; review fold: Codex serious "regex stated without scopes/exclusions"; Claude serious "exclusions not mechanical")
- **Include:** reachable application source + the enumerated deploy/config manifests.
- **Exclude (mechanical glob set):** paths matching `**/test/**`, `**/tests/**`, `**/__tests__/**`, `*.test.*`, `*.spec.*`, `**/fixtures/**`, `**/mocks/**`, `**/e2e/**`, `**/docs/**`, `**/examples/**`, `*.example`, `*.sample`, `**/storybook/**`, `**/.storybook/**`, `**/dist/**`, `**/build/**`, `**/.next/**`, `**/out/**`, `**/vendor/**`, `*.min.js`, lockfiles, comments. A hit only in excluded scope → drop or `needs-check`, never provable-fatal.
- **Reachability:** every `provable` cell additionally requires the Section-0 entrypoint-reachability gate (no dead code, no `__main__`-only `app.run` under a WSGI deploy).
- **"Real-looking value" class (mechanical, for `DC-ENV-COMMITTED`):** a tracked-`.env`/config line is a finding-eligible value when its right-hand side is NOT a placeholder (`example`, `changeme`, `your_`, `xxxxx`, `dummy`, `placeholder`, `<...>`, empty) AND is an environment-specific concrete value (a real host/URL/port/flag). Benign tracked defaults (a port `3000`, a public feature flag) are not serious by themselves — require either production-specificity or a security impact.

---

## 3. Per-tier severity table

Rows = finding type (one row per canonical check ID; one Section-2 finding type ↔ one row, so the deterministic verdict function has no ambiguity — review fold: Claude minor "collapsed env-split row"). Honesty rule: every `fatal` cell is a `provable`+reachable finding; every `needs-check` is **capped at serious** (marked †).

| Finding (check ID) | Hobby / Demo | Launch-ready | Scale / Commercial |
| --- | --- | --- | --- |
| Flask/Werkzeug interactive debugger on, reachable prod entrypoint (`DC-DEBUG`, RCE+traces, provable) | **serious** | **fatal** | **fatal** |
| Django `DEBUG=True` literal, no env, reachable settings (`DC-DEBUG`, info-disclosure/SECRET_KEY leak, provable) | **serious** | **fatal** | **fatal** |
| Default-True debug env branch (`getenv('DEBUG',True)` etc.) reachable (`DC-DEBUG`, provable) | **serious** | **fatal** | **fatal** |
| Debug from committed env file / dashboard / not on entrypoint †(`DC-DEBUG`, needs-check) | minor | serious | serious |
| Committed env-specific config literal in a server app (`DC-ENVSPLIT-LITERAL`, provable) | minor | serious | serious |
| Tracked `.env` with real environment-specific config values (`DC-ENV-COMMITTED`, provable) | minor | serious | serious |
| Env read only for innocuous keys; security settings stay shared †(`DC-ENVSPLIT-PARTIAL`, needs-check) | minor | serious | serious |
| `process.env`/`os.environ` not found at all (server app; excl. static frontends) †(`DC-ENVSPLIT`, needs-check, cap minor) | minor | minor | minor |
| Absolute developer path in source (`DC-HARDCODE-PATH`, provable) | minor | serious | serious |
| Hardcoded host/URL/port as sole ungated value †(`DC-HARDCODE-HOST`, needs-check) | minor | serious | serious |
| Hardcoded host with an env-gated fallback †(`DC-HARDCODE-HOST`, needs-check) | minor | minor | minor |
| Dev *debugger* server as resolved prod entrypoint (`DC-DEVSERVER`, provable) | minor | **fatal** | **fatal** |
| Plain dev server (unoptimized/single-process) as prod entrypoint (`DC-DEVSERVER`, provable) | minor | serious | serious |
| `NODE_ENV` not explicitly production in committed config †(`DC-NODEENV`, needs-check) | minor | minor | serious |
| Expected build step missing in repo †(`DC-BUILD`, needs-check) | minor | minor | serious |
| Docker image runs as root / no `USER` (`DC-IMAGE-ROOT`, provable) | minor | minor | serious |
| `:latest` / unpinned base image †(`DC-IMAGE-TAG`, needs-check, cap minor) | minor | minor | minor |
| Source maps / unminified bundle shipped to prod by config flag (`DC-SOURCEMAP`, provable) | minor | minor | serious |
| Hardcoded verbose log level (`level:'debug'`/`logging.DEBUG`) (`DC-LOGLEVEL`, provable) | minor | minor | minor |
| Reflected-origin + credentials CORS / unsafe allowlist (`DC-CORS-CREDS`, CWE-942, provable) | minor | serious | serious |
| Wildcard/no-origin CORS WITHOUT credentials (public API) †(`DC-CORS-PUBLIC`, needs-check) | minor | minor | minor |
| Literal `*` + credentials (browser-rejected, inert/broken) (`DC-CORS-CREDS`, provable but minor) | minor | minor | minor |
| Missing / ineffective security header, per context †(`DC-HEADERS`, needs-check) | minor | serious | serious |

Notes:
- **Debug-on is bumped to serious at Hobby** (was minor): Django `DEBUG=True` leaks SECRET_KEY + full env on any error page = a secret leak even by the Hobby "don't leak secrets" bar; the Werkzeug debugger is an unauthenticated-RCE surface. Rating either minor at any tier is inconsistent with tiers.md (review fold: Claude minor). It is fatal at Launch-ready+.
- **Two genuinely fatal-at-Launch+ rows:** debug-on (reachable, provable) and a dev *debugger* server as the resolved entrypoint. Everything else tops out at serious.
- CORS: only the **reflected-origin+credentials** shape is serious-provable. Public non-credentialed wildcard is minor/needs-check (often an intentional public API). Literal-`*`+credentials is browser-rejected → minor.
- Every † row is `needs-check` → never exceeds serious (the two cap-minor rows never exceed minor).

---

## 4. Calibrated examples (3)

**Example 1 — Flask debugger reachable as the prod entrypoint (provable, fatal at Launch+)**
```python
# app.py  (Dockerfile CMD ["python","app.py"] — this IS the resolved entrypoint, Section 0)
app.run(host="0.0.0.0", port=5000, debug=True)
```
→ **fatal** at Launch-ready/Scale, **serious** at Hobby · `debug=True` ships the Werkzeug interactive debugger to prod = stack-trace leak + arbitrary-code console (B201/CWE-94 semantics). `host="0.0.0.0"` is **noted only as corroboration that this is the exposed entrypoint** — it is NOT a finding on its own (required in containers). If instead the Dockerfile ran `gunicorn app:app` and this line sat under `if __name__ == "__main__":`, it would be **needs-check** (never executes in prod), not fatal.

**Example 2 — dev server as the resolved entrypoint, runs as root (provable)**
```dockerfile
# Dockerfile
FROM node:latest                 # DC-IMAGE-TAG: unpinned base (needs-check, minor)
# (no USER directive)            # DC-IMAGE-ROOT: runs as root (provable)
CMD ["npm", "start"]             # package.json "start": "next dev"  → DC-DEVSERVER
```
→ `npm start` resolves one hop to `next dev` → **dev server as prod entrypoint**: serious at Launch-ready/Scale (a Next dev server is unoptimized/single-process — reliability, not RCE → serious, not fatal). Runs-as-root → serious at Scale (provable). `:latest` → minor needs-check. No `NODE_ENV` in the image is **needs-check minor** — most hosts default it to production; verify. Three distinct check IDs, no double-count.

**Example 3 — the actually-exploitable CORS shape (provable, serious) vs the inert one**
```js
// server.js  (Express, browser-facing — DC-CORS sub-gate passes: app.use + routes present)
app.use(cors({ origin: true, credentials: true }))   // reflects caller origin + credentials
// no effective helmet()/CSP anywhere
```
→ CORS line: **serious** at Launch-ready/Scale (`DC-CORS-CREDS`, CWE-942) · `origin: true` **reflects** the request's Origin and allows credentials → any website makes authenticated cross-origin requests as your logged-in users. (Contrast: `cors({ origin: "*", credentials: true })` is **browser-rejected and inert** → minor, not serious; and bare `cors()` without credentials is an intentional-public-API shape → minor/needs-check.)
→ Missing headers: **needs-check**, minor→serious by tier (`DC-HEADERS`) · source registers no effective CSP/HSTS, but a CDN may add them at the edge — "verify your deploy sets these," never a hard-cap.

---

## 5. Evidence + fix

Evidence uses the pinned schema verbatim: `"<path>:<line> — <one-line description>"`, plus `confidence: confirmed | needs-check`. `confirmed` ⇔ a `provable`+reachable finding; `needs-check` ⇔ runtime/dashboard/edge/topology-dependent. Cite CWE/Bandit ids only as **exact-match semantics labels** (e.g. "(B201/CWE-94 semantics)"), never as broader authority — and use our local `DC-*` id as the primary key (review fold: Codex minor "Bandit IDs attached to broader conclusions").

**Absence-evidence schema (review fold: Codex serious "repo-wide absences have no honest path:line, examples fabricate line 1"):** an absence finding (`DC-HEADERS`, `DC-ENVSPLIT`, `DC-BUILD`, `DC-IMAGE-ROOT`) has no offending line. Cite the **anchor file** with no line number and name the searched scope:
`"<anchor> (searched: <scope>) — <what was absent>"`. Anchor = the server-init/app-root file for code findings, the Dockerfile for image findings, the deploy manifest for header/build findings. Emit **one absence finding per anchor** (a monorepo with two Express apps lacking headers → two findings) so re-runs are deterministic. Do NOT fabricate `:1`.

| Finding (check ID) | Evidence (example) | Fix — senior | Fix — non-technical |
| --- | --- | --- | --- |
| Debug in prod (`DC-DEBUG`) | `app.py:42 — Flask debug=True on resolved entrypoint (B201/CWE-94 semantics)` · confirmed | Drive `debug` from an env var defaulting **False**; never `True` in source; never the Werkzeug debugger in prod. | Turn off "debug mode" before launch — right now any error shows your code and lets people run commands on your server. |
| Django debug (`DC-DEBUG`) | `settings/prod.py:5 — DEBUG=True literal, no env read (info disclosure)` · confirmed | `DEBUG=False`; read from env with a False default; prod settings module must set it off. | Debug is on — your error pages leak your secret key and settings. Turn it off for production. |
| Debug from env file / not entrypoint (`DC-DEBUG`) | `.env.development:1 — FLASK_DEBUG=1 in committed dev env; confirm prod override` · needs-check | Confirm the prod platform sets `FLASK_DEBUG=0`/`DEBUG=False`; don't rely on a committed dotenv. | This looks like a dev setting — double-check your production host turns debug off. |
| Committed env-specific config (`DC-ENVSPLIT-LITERAL`) | `config.py:8 — prod DB host hardcoded, no env read in a server app` · confirmed | Introduce an env-keyed config layer; read environment-specific values from the platform. | Your settings are baked into the code instead of read from your host — add a production-vs-development switch. |
| Tracked `.env` config (`DC-ENV-COMMITTED`) | `.env:3 — committed environment-specific config value; not templated` · confirmed | Add `.env.example`, gitignore `.env`, load real values from the platform. (Secret values → secrets module.) | Don't ship your real settings file — keep a blank template and put live values in your host. |
| `process.env` not found (`DC-ENVSPLIT`) | `src/server.ts (searched: src/**) — no env-based config found` · needs-check | Verify the platform injects config; centralize env reads. | Couldn't find environment-based settings — fine if your host injects them; double-check. |
| Hardcoded path (`DC-HARDCODE-PATH`) | `pipeline.py:7 — absolute dev path /Users/me/data hardcoded` · confirmed | Read paths from env/config; no machine-specific absolute paths in source. | You've got a path to your own laptop baked in — it won't exist on the server. Read it from a setting. |
| Hardcoded host, ungated (`DC-HARDCODE-HOST`) | `api.ts:7 — http://localhost:3000 as sole API base (no env fallback)` · needs-check | Move to env-derived config; keep the literal only as an env-gated fallback. | A "localhost" address is hardwired in — it won't work once deployed. Read it from a setting. |
| Dev server as entrypoint (`DC-DEVSERVER`) | `Dockerfile:18 — CMD npm start → next dev (dev server in prod image)` · confirmed | Use `build` then `start`/`next start`; set `NODE_ENV=production`. | Your deploy runs the *development* server — switch it to the built/production command. |
| `NODE_ENV` not production (`DC-NODEENV`) | `Dockerfile (searched: Dockerfile) — no ENV NODE_ENV=production` · needs-check | Most hosts default to production; set `ENV NODE_ENV=production` explicitly if yours doesn't. | Probably fine — most hosts run production by default; confirm yours does. |
| Build step missing (`DC-BUILD`) | `package.json:6 — TS/bundler present but no build script` · needs-check | Add a `build` step or confirm the host builds; verify the prod artifact. | Looks like the build step is missing — fine if your host builds for you; double-check. |
| Image runs as root (`DC-IMAGE-ROOT`) | `Dockerfile (searched: Dockerfile) — no USER directive; container runs as root` · confirmed | Add a non-root `USER`; set k8s `runAsNonRoot`. | Your container runs as the all-powerful "root" user — add a normal user so a breakin is contained. |
| Unpinned base image (`DC-IMAGE-TAG`) | `Dockerfile:1 — FROM node:latest (unpinned)` · needs-check | Pin to a digest or explicit version for reproducibility. | Pin your base image to a fixed version so builds don't change under you. |
| Source maps in prod (`DC-SOURCEMAP`) | `next.config.js:4 — productionBrowserSourceMaps: true` · confirmed | Disable prod source maps unless intentionally publishing them. | Your readable source code is shipped to browsers — turn off production source maps. |
| Verbose log level (`DC-LOGLEVEL`) | `logging.py:3 — logging.basicConfig(level=logging.DEBUG)` · confirmed | Default to INFO/WARN in prod; drive level from env. | Logs are set to the noisiest level — set them to normal for production. |
| CORS reflected + credentials (`DC-CORS-CREDS`) | `server.js:9 — cors({origin:true, credentials:true}) reflects origin (CWE-942)` · confirmed | Set an explicit origin allowlist; never reflect origin with credentials; no suffix/substring matching. | Any website can talk to your API as your logged-in users — lock it to your own domain(s). |
| CORS public, no creds (`DC-CORS-PUBLIC`) | `server.js:9 — cors() wildcard, no credentials (public API)` · needs-check | Fine if the API is intentionally public; restrict if responses are sensitive. | Your API is open to all sites — fine if it's meant to be public; lock it down if it isn't. |
| Missing headers (`DC-HEADERS`) | `server.js (searched: app source) — no effective helmet()/CSP/HSTS` · needs-check | Register `helmet()` **before** routes / framework secure-defaults; verify the edge isn't already setting them. | No standard browser-safety headers found in your code — verify your host/CDN adds them, or add them. |

Rules carried from the meta design:
- A finding may be `fatal` (and hard-cap the verdict) **only if `provable`/`confirmed` AND reachable from the effective entrypoint** (Section 0). Every `needs-check` finding is "likely / couldn't verify — check X" and capped at `serious` (two rows capped at `minor`).
- Hardcoded-**secret** values are out of scope → defer to the secrets module. This module owns hardcoded non-secret **config** and structural deploy defects. tfstate/`.npmrc`-with-tokens are **secrets-module territory** (they hold credentials) — we do not duplicate; if seen, note "looks credential-bearing → see secrets findings." (review fold: Claude minor "decide tfstate/.npmrc ownership" — assigned to secrets.)
- If the CORS sub-gate fails (no browser-facing server), emit the CORS N/A line and run the rest of the vertical. Security headers are gated per-header/per-document-type (Section 1), not by server ownership, so a static site still gets CSP/clickjacking checks.

---

## Review fold

Two independent reviews of the prior draft. Claude: overall **revise**. Codex: overall **reject**. The two converged on the same core defects (B104, CORS conflation, absence-implies-runtime, entrypoint reachability). Resolution per point:

### Accepted (changed the doc)
- **`0.0.0.0`/B104 as provable-serious** (BOTH, fatal) — `0.0.0.0` is required in containers/PaaS; a regex can't prove it's the exposed surface. **Removed the standalone B104 row**; `0.0.0.0` now appears only as corroborating detail co-occurring with `debug=True` (Example 1, Section 2.A note). Also removed from the hardcoded-config cue list (dedup).
- **`assert ` grep / B101 as provable-fatal** (BOTH, fatal) — bare `assert` floods every Python repo and exploitability needs prod `-O`. **Removed the B101 row entirely.** A bare `assert` is not auth-detectable by grep and `-O` is rare/unprovable statically; keeping a needs-check row would still flood, so it is dropped from v1 scope (can return as an AST+dataflow check later). Recorded here as a deliberate omission.
- **CORS conflation** (BOTH, serious/fatal) — split into `DC-CORS-PUBLIC` (wildcard/no-origin without credentials → minor/needs-check, often intentional) and `DC-CORS-CREDS` (reflected-origin+credentials → serious provable, CWE-942). Added unsafe-allowlist shapes (null/regex `.*`/suffix/substring/echo). Per-shape mechanical detection spelled out.
- **Example 3 mis-taught `origin:"*"`+credentials as worst** (BOTH, serious) — corrected: literal-`*`+credentials is **browser-rejected/inert → minor**. Replaced the example snippet with `origin: true, credentials: true` (the real exploit) and added the inert-case contrast.
- **env-never-read → provable-serious** (BOTH, serious) — honesty-rule inversion; false-positives on static frontends/IaC/Next+Vercel/secret-manager. **Demoted to needs-check capped minor**, static frontends explicitly N/A, and added positive-trigger rows (`DC-ENVSPLIT-LITERAL`, `DC-ENVSPLIT-PARTIAL`) so we flag a real defect, not an absence.
- **`FLASK_DEBUG=1` in committed env as provable-fatal** (BOTH, serious) — moved committed-env/dashboard debug to `needs-check` capped serious; kept provable/fatal only for in-source literals on the resolved entrypoint.
- **Missing debug vectors** (BOTH, serious) — added `app.config['DEBUG']`, `app.config.update(DEBUG=`, FastAPI/Starlette `debug=True`, default-True env branches (`getenv('DEBUG',True)`, `!= 'False'`), `uvicorn --reload`; Django glob now covers the whole `settings/` package and `*settings*.py`. Separated Django info-disclosure from Flask RCE.
- **Hardcoded-config cue noise + non-mechanical exclusions** (BOTH, serious) — tightened to ungated-literal only (exclude `X || 'localhost'` fallbacks), absolute dev paths kept provable, `localhost` demoted to needs-check, mechanical exclusion glob set defined once, added parsed URL/IP detection (private IPs/.local/host.docker.internal/assembled URLs), dropped `0.0.0.0`.
- **Debug at Hobby = minor inconsistent with tiers.md** (Claude, minor) — bumped debug-on to **serious at Hobby**, fatal at Launch+.
- **Section 1 "imported AND used" doesn't fit config files** (Claude, minor) — stated deploy/config FILES are signals by presence; framework signals require import+boot; defined the CORS "used" test (route/middleware registration, not `.listen()`).
- **NODE_ENV absence as provable** (BOTH, minor) — reclassified `needs-check` (hosts default to production); only serious at Scale with a positive non-prod signal.
- **Missing high-frequency checks** (Claude, minor) — added source-maps-in-prod (`DC-SOURCEMAP`), Docker-runs-as-root (`DC-IMAGE-ROOT`), unpinned base image (`DC-IMAGE-TAG`), hardcoded verbose log level (`DC-LOGLEVEL`).
- **Section-2 finding ↔ table row ambiguity** (Claude, minor) — one canonical check ID per row; split env-split into distinct rows; deterministic verdict preserved.
- **Entrypoint reachability** (Codex fatal x2 + serious "`debug=True` in `__main__`") — added Section 0 effective-entrypoint gate; every provable cell requires reachability; `__main__`-only `app.run` under a WSGI deploy is needs-check.
- **Manifests not mechanically covered** (Codex serious) — enumerated supported manifests (K8s/Helm/ECS/Cloud Run/systemd/nginx/Firebase/Azure SWA) + precedence + coverage-limited note.
- **Alias/nested-script resolution** (BOTH, serious) — Section 0 resolves `npm start`→script→`next dev`, compose/k8s `command`/`args` overrides.
- **Dev server always fatal** (Codex serious) — reserved fatal for the dev *debugger* server; plain unoptimized dev server is serious.
- **Header presence hides disabled/late/route-gap values; no required header set; static sites need CSP** (Codex serious x3) — `DC-HEADERS` now checks effective values + ordering + route coverage; required set defined by HTML/API/HTTPS context; header gate is per-header/per-document-type, so static-only sites still get CSP/clickjacking.
- **Tracked `.env` evaluated independently of `.env.example`; "real-looking" non-mechanical** (Codex serious x2) — `DC-ENV-COMMITTED` no longer requires absence of an example; defined a mechanical value class.
- **Absence findings fabricate `:1`** (Codex serious) — defined an absence-evidence schema (anchor + searched scope, no fabricated line).
- **Regex stated without expressions/scopes/exclusions; findings don't enforce imported-and-used/dead-code** (Codex serious x2) — defined the scope/exclusion glob set once and required the reachability gate on every provable cell.
- **Bandit/CWE ids attached to broader conclusions** (Codex minor) — use local `DC-*` ids as primary; cite Bandit/CWE only as "semantics" labels for exact-match correspondence.
- **`origin` env-driven allowlist** (Codex serious) — `DC-CORS-CREDS` needs-check branch for dynamic allowlists.

### Rejected (no change, with reason)
- **Codex: "reserve fatal for confirmed debugger/RCE only" applied to Django `DEBUG=True`** — partially rejected. Django `DEBUG=True` is not RCE, but it leaks SECRET_KEY + full environment on every error page = a confirmed secret-disclosure surface, which tiers.md treats as fatal-class at Launch+. We keep it fatal at Launch+ but **labeled as info-disclosure, not RCE** (the distinction Codex asked for), and separate it from the Flask debugger row. Net: severity kept, framing corrected.
- **Codex: "use AST/dataflow plus runtime flags" for assert** — rejected as a v1 build requirement (the skill is grep/Glob/Read-based per `docs/DESIGN.md`; no AST engine). Instead of shipping a weak grep, the assert/B101 check is **dropped** until an AST pass exists. Honest omission rather than a false-positive generator.
- **Codex: "require demonstrated unintended direct exposure" for `0.0.0.0`** — rejected as infeasible statically (that's a runtime/topology fact). Resolved by **removing the check** rather than gating it on something we can't observe.

### Round 2 (post-revision re-review, 2026-06-26)

After the round-1 fold above, the revised doc went back through two independent reviews before the module was built:

- **Claude — overall: no issues.** Nothing flagged; no changes folded.
- **Codex — overall: no issues.** Nothing flagged; no changes folded.

Resolution: **0 changes folded in round 2.** Both reviewers were satisfied with the round-1 revisions (B104 removal, CORS split, entrypoint-reachability gate, absence-evidence schema, positive-trigger env-split, manifest enumeration). The doc is unchanged by round 2 and is the basis for the built module `references/deploy-config.md`.
