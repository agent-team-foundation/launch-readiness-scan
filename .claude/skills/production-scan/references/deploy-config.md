# Deploy & config (`key: deploy-config`)

Reference module for the `deploy-config` vertical. Five sections in the `_TEMPLATE.md` order.
Honesty rule (`docs/DESIGN.md` §"Statically provable vs. inferred"): only statically-`provable`
findings that are **reachable from the effective production entrypoint** (Section 0) may be
`fatal`; runtime/dashboard/topology/edge-dependent risks are `needs-check`, capped at `serious`.

Evidence string is the pinned schema verbatim: `"<path>:<line> — <one-line description>"` plus a
`confidence: confirmed | needs-check` flag. Output target: finding rows that consolidate into the mapped **display dimension** in `scan-report.json` `dimensions[]` (SKILL.md Step 2.4 closed table).

**Scope vs `secrets`:** the secrets vertical owns hardcoded **secret** values (keys, tokens,
connection strings, tracked `.env` with live keys, tfstate/`.npmrc` with tokens). This vertical
owns hardcoded non-secret **config** and structural deploy defects only. When a value looks
credential-bearing, note "looks credential-bearing → see secrets findings" and do not duplicate.

**Facts this vertical CANONICALLY OWNS (SKILL.md §"Cross-module ownership matrix").** This module is
the sole verdict-contributing emitter for each of these — any other module (`auth`, `secrets`, etc.)
that detects the same fact **cross-references this module's finding `id` and does NOT add its own
`findings[]` row**, so the summary and verdict never double-count:
- **CORS** (`Access-Control-Allow-Origin`, reflected origin, credentialed `*`) — §E, IDs `DC-CORS-*`.
- **Debug / verbose mode in prod** (interactive debugger, `DEBUG=True`, default-True env branch,
  verbose log level) — §A + §D, IDs `DC-DEBUG` / `DC-LOGLEVEL`.
- **Production source maps** (readable source shipped to browsers by config flag) — §D, `DC-SOURCEMAP`.
- **Security headers** (CSP, HSTS, `X-Frame-Options`, `nosniff`, `Referrer-Policy`) — §F, `DC-HEADERS`.

When this module emits any of the above, its **severity table (§3) is the single authority**;
other modules defer to the value here even if they would have scored it differently.

**One canonical check ID per underlying fact** — a single fact never produces two rows (so the
deterministic verdict function has no ambiguity). Run every mechanical step the same way twice
(Grep/Glob/Read regex + the entrypoint resolution below) so two runs of the same repo agree.

---

## 0. Effective-entrypoint & reachability gate (applies to every `provable` cell)

A static match is `provable`/`confirmed` **only when it is reachable from the effective production
entrypoint**. Resolve the entrypoint cheaply, in this precedence, stop at the first hit:

1. **Container/PaaS run command:** Dockerfile `CMD`/`ENTRYPOINT`; compose `command`; k8s
   `command`/`args`; `Procfile`/`fly.toml`/`render.yaml`/`app.yaml` start command. Resolve
   `npm start`/`yarn start` **one hop** into the matching `package.json` script (`start` →
   `next start`); resolve a trivial wrapper shell script one hop if readable.
2. **WSGI/ASGI app target:** `gunicorn app:app`, `uvicorn main:app` → the module it names.
3. **Framework convention entry:** `manage.py` + `DJANGO_SETTINGS_MODULE`, Next `app/`/`pages/`,
   `main.py`.

Rules:
- `debug=True` / `app.run(...)` inside `if __name__ == "__main__":` is **NOT** the prod entrypoint
  when Gunicorn/uvicorn imports the app object — that line never runs in prod → `needs-check`
  ("runs only via `python app.py`; confirm your prod command"), **not** provable-fatal.
- A literal that IS on the resolved entrypoint path (e.g. `app.debug = True` at module top-level
  imported by the WSGI target, or `DEBUG = True` in the settings module named by
  `DJANGO_SETTINGS_MODULE`) → `provable`.
- Entrypoint unresolvable → affected findings are `needs-check`, never silently dropped, never
  provable-fatal.

Sections 2.A / 2.D / 2.E reference this gate rather than repeating it.

## 1. Applies when

**Applies when** the repo has any deploy or run surface — it ships somewhere; not a pure library
or a never-deployed script.

Two distinct signal kinds (the contract's "imported AND used" test applies only to the second):

- **Deploy/config FILES are signals by presence** (not imported code → "imported AND used" does
  not apply): `Dockerfile`, `docker-compose.yml`/`compose.yaml`, `vercel.json`, `netlify.toml`,
  `fly.toml`, `render.yaml`, `Procfile`, `app.yaml`, `railway.json`, k8s/Helm manifests (`*.yaml`
  with `kind: Deployment`/`Pod`/`CronJob`), `*.tf` with a compute/app resource, `systemd` unit,
  `nginx`/`apache` site config, `firebase.json`, Azure SWA config. A present-but-unreferenced
  Dockerfile counts.
- **Framework signals require import + boot** (the import+used rule): Flask/Django/FastAPI/
  Starlette, Express/Fastify/Nest, Next/Nuxt/Remix, Rails — imported AND referenced
  (route/decorator/`app.use`/`createServer`).
- A `start`/`build` script in `package.json` (or equivalent) that produces or serves a deployed
  artifact.

**Supported deploy manifests (enumerated):** Docker / compose, Vercel, Netlify, Fly, Render,
Heroku/Procfile, Railway, App Engine (`app.yaml`), Kubernetes + Helm (`templates/*.yaml`,
`values.yaml`), ECS task defs (`*taskdef*.json` with `containerDefinitions`), Cloud Run
(`service.yaml`), systemd units, nginx/apache server blocks, Firebase, Azure SWA. Entrypoint
precedence = Section 0. A manifest **not** in this list → scan best-effort, mark unresolved
findings `needs-check` with the coverage note
`Deploy-manifest coverage: limited — <type> not mechanically modeled.`

**CORS sub-gate** — the CORS check applies only when a **browser-facing HTTP server is present and
used**. "Used" = a route handler or middleware/CORS registration exists (`app.get/post`,
`@app.route`, `app.use(...)`, `add_middleware(CORSMiddleware...)`, a Next/Nuxt API route,
gateway-level CORS in a manifest) — regardless of whether a `.listen()`/server-boot line is
found (it may live in a separate WSGI/ASGI/entry module). Do **not** N/A a real API just because
`.listen()` wasn't located.

**Security-headers sub-gate** — gate **per header and per served-document type**, not by server
ownership:
- HTML is served (a framework app, a static-site build/`index.html`, or a CDN/`next.config`/
  `vercel.json`/`netlify.toml` `headers` block) → CSP / `X-Frame-Options` / `X-Content-Type-Options`
  / `Referrer-Policy` are in scope **even for static-only sites**.
- HTTPS expected (any prod deploy) → HSTS in scope.
- API-only JSON server (no HTML) → CSP N/A for that surface; `nosniff` + HSTS still in scope.

**N/A wording (whole vertical):**
> `N/A — No deploy or runtime surface detected (library / never-deployed script); deploy & config not applicable.`

**N/A wording (CORS sub-check only):**
> `N/A — No browser-facing HTTP server detected; CORS check not applicable.`

**Ambiguous case** (Express imported but no `.listen()` AND no route/middleware found; Dockerfile
present but entrypoint unresolved): vertical **applies**, affected findings `needs-check`.

## 2. What to look for

Each pattern is `provable` (confirmable from a static read AND reachable per Section 0 → may reach
`fatal`) or `needs-check` (runtime/dashboard/topology/edge-dependent → "likely / couldn't verify —
check X", capped `serious`). Each has a **canonical check ID**. Scopes/exclusions are defined once
at the end of this section.

### A. Debug / verbose mode on in prod (`DC-DEBUG`)
- **`provable`** (B201/CWE-94 semantics) — an **unconditional literal-True that is the runtime
  value on the resolved entrypoint** (Section 0):
  - Flask: `app.run(..., debug=True)` **only when that `app.run` is the entrypoint** (not behind
    `__main__` while Gunicorn imports the app); `app.debug = True`; `app.config['DEBUG'] = True`;
    `app.config.update(DEBUG=True)`.
  - FastAPI/Starlette: `FastAPI(debug=True)`, `Starlette(debug=True)`.
  - Django: `DEBUG = True` literal with no env read, in the settings module named by
    `DJANGO_SETTINGS_MODULE` (or, if unresolved, in any `*settings*.py` / `settings/` package
    file — glob the whole package, not just `settings.py`). Django `DEBUG=True` is **information
    disclosure** (SECRET_KEY + full env on the error page), distinct from Flask's interactive-
    debugger **RCE** — keep severities separate.
- **`provable` default-True env branch** — an env read that defaults to debug-on when unset:
  `os.getenv('DEBUG', True)`, `os.environ.get('DEBUG', 'True')`, `config('DEBUG', default=True)`,
  `... or True`, or `os.getenv('DEBUG') != 'False'` (True when unset). Unset-in-prod ⇒ debug on.
- **`needs-check`** (capped serious) — debug from a committed env/config file or platform
  dashboard: `FLASK_DEBUG=1`/`true`, `DEBUG=1` in a committed `.env`/`.env.development`/compose/k8s
  env, `--debug` not on the resolved entrypoint, or any env read with a safe/False/no default. A
  committed dev dotenv is overwhelmingly NOT the prod value — prod overrides it. Report which
  file/dashboard to confirm.
- A dev-server `--reload` (`uvicorn --reload`, `flask run`, `next dev`, `nodemon`) **as the
  resolved entrypoint** is a `DC-DEVSERVER` finding (Section D), not a debug finding — no double-count.

**Note — bind-all (`0.0.0.0`) is NOT a finding.** It is REQUIRED inside almost every
container/PaaS (Docker, Fly, Render, Heroku, k8s) to receive proxied traffic; a static regex
cannot establish external exposure vs. behind-a-proxy. Mention `0.0.0.0` **only as corroborating
detail when it co-occurs with `debug=True` in the same `app.run(...)`** (Example 1), never as its
own row. (No B104 row, no `0.0.0.0` in §C — single canonical handling.)

### B. Prod/dev env split (structural)
Positive triggers only — never "env absent ⇒ no split" (that inverts the honesty rule and
false-positives static frontends, IaC apps, Next+Vercel, secret-manager/mounted-file config).
- **`provable`** (`DC-ENVSPLIT-LITERAL`) — a single committed config file hardcodes
  environment-specific values with no env read, in a **server-side** app (e.g. `config.py`/
  `config.js` with a production DB host literal and no `os.environ`/`process.env` nearby), OR the
  app branches on environment **inconsistently** (a hardcoded prod value next to a dev one). A
  positive defect, not an absence.
- **`provable`** (`DC-ENV-COMMITTED`) — a tracked `.env` whose **loaded** values are
  environment-specific config baked into the repo (config-not-templated defect). Evaluate the
  tracked `.env` **independently of whether a `.env.example` exists**. Use the mechanical
  "real-looking value" class (section end). Secret *values* → secrets module; here flag the
  structural config-not-templated defect only.
- **`needs-check`** (`DC-ENVSPLIT`, capped **minor**) — `process.env`/`os.environ` simply not
  found across source. At most "couldn't find env-based config — verify your platform injects it."
  **Explicitly N/A for static-only frontends** (Vite/CRA build, env injected at build time) — do
  not flag.
- **`needs-check`** (`DC-ENVSPLIT-PARTIAL`, capped serious) — env IS read but only for innocuous
  keys (e.g. only `PORT`) while security-sensitive settings stay shared/hardcoded; inspect the
  relevant settings individually — do not let any env read suppress the finding.

### C. Hardcoded config (non-secret) (`DC-HARDCODE-*`)
- **`provable`** (`DC-HARDCODE-PATH`) — an **absolute developer path** in application source:
  `/Users/<name>/...`, `C:\Users\...`, `/home/<name>/...`. The genuinely high-confidence subset.
- **`needs-check`** (`DC-HARDCODE-HOST`, capped serious) — a host/URL/port literal used as the
  value with **NO adjacent env read on the same logical assignment**. Detect parsed URLs/IPs, not
  just literal `localhost`: `localhost`, `127.0.0.1`, private IPs (`10.`/`192.168.`/`172.16-31.`),
  `.local`, `host.docker.internal`, a staging/dev hostname, a hardcoded port, assembled URLs
  (constant-propagate one hop). **Exclude env-gated fallbacks** (`process.env.API ||
  'http://localhost:3000'`, `os.getenv('URL', 'localhost')`, `env(...) ?? '...'`) — those are
  minor/needs-check, not the high-signal case. Only the **ungated literal as the sole value** is
  the real defect; bare `localhost` with a fallback is demoted to minor.
- `0.0.0.0` is **not** in this list (single canonical handling — see §A note).

### D. Build step / image entrypoint (`DC-DEVSERVER`, `DC-NODEENV`, `DC-BUILD`, `DC-IMAGE-*`, `DC-SOURCEMAP`, `DC-LOGLEVEL`)
- **`provable`** (`DC-DEVSERVER`) — a **dev server as the resolved prod entrypoint** (Section 0):
  `flask run`, `npm run dev`/`yarn dev`, `next dev`, `vite` (dev), `nodemon`,
  `python manage.py runserver`, `uvicorn --reload`, `rails server` in dev mode. Resolve aliases and
  nested scripts: `npm start` → the `start` script → `next dev` is a finding; honor compose
  `command` overrides and k8s `command`/`args`. Reserve **fatal** for a confirmed dev *debugger*
  server (Flask/Werkzeug dev server, `--reload` exposing the reloader). A plain dev server that is
  merely unoptimized/single-process is **serious**, not fatal.
- **`needs-check`** (`DC-NODEENV`, capped serious) — `NODE_ENV` not explicitly `production`. Most
  managed hosts (Vercel, Netlify, Heroku, Render) default it to production; `npm ci --omit=dev`/
  `npm start` conventions imply it — absence from committed config does NOT mean not-production at
  runtime. Wording: "no explicit `NODE_ENV=production` in committed config — most hosts default to
  production; verify yours does." Only raise to serious **at Scale** when there is **also** a
  positive non-prod signal (e.g. dev deps required at runtime).
- **`needs-check`** (`DC-BUILD`, capped serious) — a build step is expected (TS/JSX/bundler
  present) but no `build` script / build stage found; the platform may auto-build (Vercel/Netlify).
- **`provable`** (`DC-IMAGE-ROOT`) — **Docker image runs as root**: no `USER` directive in the
  Dockerfile (and no `securityContext.runAsNonRoot` in the k8s manifest).
- **`needs-check`** (`DC-IMAGE-TAG`, capped **minor**) — `:latest` / unpinned base image
  (`FROM node` with no tag) — reproducibility/supply-chain.
- **`provable`** (`DC-SOURCEMAP`) — source maps / unminified bundles shipped to prod by **config
  flag** (not `.map`-file presence, which is gitignored/build-local): `productionBrowserSourceMaps:
  true` (Next), `devtool: 'eval-source-map'`/`'source-map'` in a prod webpack config,
  `sourcemap: true` in a prod Vite/Rollup build.
- **`provable`** (`DC-LOGLEVEL`) — a **hardcoded verbose log level** as the value: `level: 'debug'`/
  `'trace'`, `logging.basicConfig(level=logging.DEBUG)`, `LOG_LEVEL = 'debug'` literal with no env
  read.

### E. CORS shape (`DC-CORS-PUBLIC`, `DC-CORS-CREDS`) *(sub-gated — browser-facing server only)*
Two finding types — NOT the same risk:
- **`DC-CORS-PUBLIC` (`needs-check`/minor)** — wildcard or no-origin **WITHOUT credentials**:
  Express `cors()` with no options, `cors({origin:'*'})`, Flask `CORS(app)`/`origins="*"`,
  `Access-Control-Allow-Origin: *` with no `Access-Control-Allow-Credentials: true`. The browser
  treats this as a public, non-credentialed API — **frequently intentional and safe**.
  Minor/needs-check, never serious by default; only raise if it co-occurs with evidence the
  responses are sensitive/authenticated.
- **`DC-CORS-CREDS` (`provable`/serious, CWE-942)** — the genuinely exploitable shape:
  **reflected/echoed origin WITH credentials**. `cors({ origin: true, credentials: true })`, an
  origin-reflecting function (`origin: (o, cb) => cb(null, true)` / echoes `req.headers.origin`),
  `origin: /regex/`, `origin: <array>` with `credentials: true`, Flask-CORS
  `supports_credentials=True` with a reflecting/permissive origin, or manual
  `Access-Control-Allow-Origin: <echo of request Origin>` + `Allow-Credentials: true`. Also flag
  the unsafe-allowlist shapes: `null` origin allowed, regex `.*`, suffix/substring origin checks
  (`origin.endsWith('example.com')` matches `evil-example.com`).
- **Credentialed literal-`*` — owned value is `minor` (reconciled, not a judgement call):**
  `origin: "*"` **with** `credentials: true` is **browser-rejected and INERT** — every browser
  refuses to send credentials when ACAO is literal `*`, so the request fails CORS. It is a real
  misconfig (a broken-config defect), but **not exploitable**. This vertical is the canonical CORS
  owner, so the **authoritative severity for this shape is `minor`** at every tier — if `auth` or
  another module scored it `serious`, **this module's `minor` wins** and that module must
  cross-reference this `DC-CORS-CREDS` finding rather than emit its own. Never call it "the worst
  CORS shape." (Contrast `DC-CORS-CREDS` reflected-origin + credentials, which IS serious-provable.)
- **`needs-check`** (`DC-CORS-CREDS`) — origin from an env var / allowlist function whose contents
  are external: "allowlist is dynamic — verify it isn't reflecting/`*` in prod."
- Validate **effective config across app and gateway** (a manifest-level / API-gateway CORS counts
  as the registration); route-specific policies counted per route.

### F. Missing / ineffective security headers (`DC-HEADERS`) *(always `needs-check`, capped serious)*
- **`needs-check`** — for each in-scope header (per the Section-1 per-header/per-document-type
  gate), check for a **registered AND effective** source-level setter, not just a name:
  - **Required set by context:** HTML-serving → CSP, `X-Frame-Options` (or CSP `frame-ancestors`),
    `X-Content-Type-Options: nosniff`, `Referrer-Policy`; HTTPS → HSTS (`Strict-Transport-Security`
    / Django `SECURE_HSTS_SECONDS`>0 + `SECURE_SSL_REDIRECT`); API JSON → `nosniff` + HSTS.
  - **Effective-value checks:** `helmet({ contentSecurityPolicy: false })` or `helmet()` registered
    **after** the routes (middleware ordering) → headers NOT applied → still a finding. A setting
    name present but disabled/empty (`SECURE_HSTS_SECONDS = 0`, `CSP_DEFAULT_SRC` unset) → finding.
    Validate ordering and route coverage where cheaply resolvable; where not, say so.
  - **Sources counted:** Express `helmet()`/manual `res.setHeader`, Django `SECURE_*`/`django-csp`,
    FastAPI middleware, `next.config`/`vercel.json`/`netlify.toml` `headers` block, nginx
    `add_header`, CDN config.
- **Always `needs-check`** — source may not register a header but a CDN/proxy/platform may add it
  at the edge (we can't probe the live response). Wording: "no effective `<header>` setter found in
  source — verify your deploy/CDN sets it."

### Scopes, exclusions & value classes (defined once)
- **Include:** reachable application source + the enumerated deploy/config manifests.
- **Exclude (mechanical glob set):** `**/test/**`, `**/tests/**`, `**/__tests__/**`, `*.test.*`,
  `*.spec.*`, `**/fixtures/**`, `**/mocks/**`, `**/e2e/**`, `**/docs/**`, `**/examples/**`,
  `*.example`, `*.sample`, `**/storybook/**`, `**/.storybook/**`, `**/dist/**`, `**/build/**`,
  `**/.next/**`, `**/out/**`, `**/vendor/**`, `*.min.js`, lockfiles, comments. A hit only in
  excluded scope → drop or `needs-check`, never provable-fatal.
- **Reachability:** every `provable` cell additionally requires the Section-0 entrypoint-
  reachability gate (no dead code, no `__main__`-only `app.run` under a WSGI deploy).
- **"Real-looking value" class (mechanical, for `DC-ENV-COMMITTED`):** a tracked-`.env`/config line
  is finding-eligible when its right-hand side is NOT a placeholder (`example`, `changeme`,
  `your_`, `xxxxx`, `dummy`, `placeholder`, `<...>`, empty) AND is an environment-specific concrete
  value (a real host/URL/port/flag). Benign tracked defaults (a port `3000`, a public feature flag)
  are not serious by themselves — require production-specificity or a security impact.

## 3. Per-tier severity table

Rows = finding type (one row per canonical check ID — one Section-2 finding type ↔ one row, so the
verdict function has no ambiguity). Cells = `fatal | serious | minor`. Every `fatal` cell is a
`provable`+reachable finding; every `needs-check` is capped at serious (marked †; two rows capped
at minor).

| Finding (check ID) | Hobby / Demo | Launch-ready | Scale / Commercial | Confidence |
| --- | --- | --- | --- | --- |
| Flask/Werkzeug interactive debugger on, reachable prod entrypoint (`DC-DEBUG`, RCE+traces) | serious | **fatal** | **fatal** | confirmed |
| Django `DEBUG=True` literal, no env, reachable settings (`DC-DEBUG`, info-disclosure/SECRET_KEY leak) | serious | **fatal** | **fatal** | confirmed |
| Default-True debug env branch (`getenv('DEBUG',True)` etc.) reachable (`DC-DEBUG`) | serious | **fatal** | **fatal** | confirmed |
| Debug from committed env file / dashboard / not on entrypoint †(`DC-DEBUG`) | minor | serious | serious | needs-check |
| Committed env-specific config literal in a server app (`DC-ENVSPLIT-LITERAL`) | minor | serious | serious | confirmed |
| Tracked `.env` with real environment-specific config values (`DC-ENV-COMMITTED`) | minor | serious | serious | confirmed |
| Env read only for innocuous keys; security settings stay shared †(`DC-ENVSPLIT-PARTIAL`) | minor | serious | serious | needs-check |
| `process.env`/`os.environ` not found at all (server app; excl. static frontends) †(`DC-ENVSPLIT`, cap minor) | minor | minor | minor | needs-check |
| Absolute developer path in source (`DC-HARDCODE-PATH`) | minor | serious | serious | confirmed |
| Hardcoded host/URL/port as sole ungated value †(`DC-HARDCODE-HOST`) | minor | serious | serious | needs-check |
| Hardcoded host with an env-gated fallback †(`DC-HARDCODE-HOST`) | minor | minor | minor | needs-check |
| Dev *debugger* server as resolved prod entrypoint (`DC-DEVSERVER`) | minor | **fatal** | **fatal** | confirmed |
| Plain dev server (unoptimized/single-process) as prod entrypoint (`DC-DEVSERVER`) | minor | serious | serious | confirmed |
| `NODE_ENV` not explicitly production in committed config †(`DC-NODEENV`) | minor | minor | serious | needs-check |
| Expected build step missing in repo †(`DC-BUILD`) | minor | minor | serious | needs-check |
| Docker image runs as root / no `USER` (`DC-IMAGE-ROOT`) | minor | minor | serious | confirmed |
| `:latest` / unpinned base image †(`DC-IMAGE-TAG`, cap minor) | minor | minor | minor | needs-check |
| Source maps / unminified bundle shipped to prod by config flag (`DC-SOURCEMAP`) | minor | minor | serious | confirmed |
| Hardcoded verbose log level (`level:'debug'`/`logging.DEBUG`) (`DC-LOGLEVEL`) | minor | minor | minor | confirmed |
| Reflected-origin + credentials CORS / unsafe allowlist (`DC-CORS-CREDS`, CWE-942) | minor | serious | serious | confirmed |
| Dynamic/env-driven CORS allowlist, unresolvable †(`DC-CORS-CREDS`) | minor | minor | serious | needs-check |
| Wildcard/no-origin CORS WITHOUT credentials (public API) †(`DC-CORS-PUBLIC`) | minor | minor | minor | needs-check |
| Literal `*` + credentials (browser-rejected, inert/broken) (`DC-CORS-CREDS`) | minor | minor | minor | confirmed |
| Missing / ineffective security header, per context †(`DC-HEADERS`) | minor | serious | serious | needs-check |

Notes:
- **Debug-on is serious at Hobby** (not minor): Django `DEBUG=True` leaks SECRET_KEY + full env on
  any error page (a secret leak even by the Hobby "don't leak secrets" bar); the Werkzeug debugger
  is an unauthenticated-RCE surface. Fatal at Launch-ready+.
- **Two genuinely fatal-at-Launch+ rows:** debug-on (reachable, provable) and a dev *debugger*
  server as the resolved entrypoint. Everything else tops out at serious.
- **CORS:** only the reflected-origin+credentials shape is serious-provable. Public non-credentialed
  wildcard is minor/needs-check (often an intentional public API). Literal-`*`+credentials is
  browser-rejected → minor.
- Every † row is `needs-check` → never exceeds serious (the two cap-minor rows never exceed minor).
- Tier rule (`references/tiers.md`): highest tier any answer implies; detected reality upgrades the
  tier on real (non-dead) usage.

## 4. Calibrated examples (2–3)

**Example 1 — Flask debugger reachable as the prod entrypoint (`DC-DEBUG`, fatal at Launch+).**
```python
# app.py  (Dockerfile CMD ["python","app.py"] — this IS the resolved entrypoint, Section 0)
app.run(host="0.0.0.0", port=5000, debug=True)
```
→ **fatal** at Launch-ready/Scale, **serious** at Hobby · `confidence: confirmed`. `debug=True`
ships the Werkzeug interactive debugger to prod = stack-trace leak + arbitrary-code console
(B201/CWE-94 semantics). `host="0.0.0.0"` is **noted only as corroboration** that this is the
exposed entrypoint — never a finding on its own (required in containers). **Contrast:** if the
Dockerfile ran `gunicorn app:app` and this line sat under `if __name__ == "__main__":`, it is
**needs-check** (never executes in prod), not fatal.

**Example 2 — dev server as the resolved entrypoint, runs as root (provable).**
```dockerfile
# Dockerfile
FROM node:latest                 # DC-IMAGE-TAG: unpinned base (needs-check, minor)
# (no USER directive)            # DC-IMAGE-ROOT: runs as root (confirmed)
CMD ["npm", "start"]             # package.json "start": "next dev"  → DC-DEVSERVER
```
→ `npm start` resolves one hop to `next dev` → **dev server as prod entrypoint**: **serious** at
Launch-ready/Scale (a Next dev server is unoptimized/single-process — reliability, not RCE → not
fatal). Runs-as-root → **serious at Scale**, `confirmed`. `:latest` → **minor**, needs-check. No
`NODE_ENV` in the image is needs-check minor — most hosts default it to production; verify. Three
distinct check IDs, no double-count.

**Example 3 — the actually-exploitable CORS shape (`DC-CORS-CREDS`) vs the inert one.**
```js
// server.js  (Express, browser-facing — CORS sub-gate passes: app.use + routes present)
app.use(cors({ origin: true, credentials: true }))   // reflects caller origin + credentials
// no effective helmet()/CSP anywhere
```
→ CORS line: **serious** at Launch-ready/Scale (`DC-CORS-CREDS`, CWE-942) · `confirmed`.
`origin: true` **reflects** the request's Origin and allows credentials → any website makes
authenticated cross-origin requests as your logged-in users. **Contrast:**
`cors({ origin: "*", credentials: true })` is **browser-rejected and inert → minor**, and bare
`cors()` without credentials is an intentional-public-API shape → minor/needs-check.
→ Missing headers: **needs-check**, minor→serious by tier (`DC-HEADERS`) · source registers no
effective CSP/HSTS, but a CDN may add them at the edge — "verify your deploy sets these."

## 5. Evidence + fix

Evidence uses the pinned shape verbatim: `"<path>:<line> — <one-line description>"` + the
`confidence` flag. `confirmed` ⇔ a `provable`+reachable finding; `needs-check` ⇔
runtime/dashboard/edge/topology-dependent. Cite CWE/Bandit ids only as **exact-match semantics
labels** (e.g. "(B201/CWE-94 semantics)"), never as broader authority; the local `DC-*` id is the
primary key.

**Absence-evidence schema (SKILL.md §"Absence / out-of-repo findings" sentinel — verbatim):** an
absence finding (`DC-HEADERS`, `DC-ENVSPLIT`, `DC-BUILD`, `DC-IMAGE-ROOT`) has no offending line, so
it uses the deterministic `:0` sentinel — **never a pathless free-text string, never a fabricated
`:1`**:
- absent in-repo signal: `"<anchor>:0 — <what was absent> (searched: <scope>)"`.
- fact verifiable only off-repo: `"repo:0 — out-of-repo verification required: <what to check>"`.

Anchor = the server-init/app-root file for code findings, the Dockerfile for image findings, the
deploy manifest for header/build findings. Emit **one absence finding per anchor** (a monorepo with
two Express apps lacking headers → two findings) so re-runs are deterministic.

| Finding (check ID) | Evidence example | Fix — senior | Fix — non-technical |
| --- | --- | --- | --- |
| Flask debug (`DC-DEBUG`) | `app.py:42 — Flask debug=True on resolved entrypoint (B201/CWE-94 semantics)` · confirmed | Drive `debug` from an env var defaulting **False**; never `True` in source; never the Werkzeug debugger in prod. | Turn off "debug mode" before launch — right now any error shows your code and lets people run commands on your server. |
| Django debug (`DC-DEBUG`) | `settings/prod.py:5 — DEBUG=True literal, no env read (info disclosure)` · confirmed | `DEBUG=False`; read from env with a False default; the prod settings module must set it off. | Debug is on — your error pages leak your secret key and settings. Turn it off for production. |
| Debug from env file / not entrypoint (`DC-DEBUG`) | `.env.development:1 — FLASK_DEBUG=1 in committed dev env; confirm prod override` · needs-check | Confirm the prod platform sets `FLASK_DEBUG=0`/`DEBUG=False`; don't rely on a committed dotenv. | This looks like a dev setting — double-check your production host turns debug off. |
| Committed env-specific config (`DC-ENVSPLIT-LITERAL`) | `config.py:8 — prod DB host hardcoded, no env read in a server app` · confirmed | Introduce an env-keyed config layer; read environment-specific values from the platform. | Your settings are baked into the code instead of read from your host — add a production-vs-development switch. |
| Tracked `.env` config (`DC-ENV-COMMITTED`) | `.env:3 — committed environment-specific config value; not templated` · confirmed | Add `.env.example`, gitignore `.env`, load real values from the platform. (Secret values → secrets module.) | Don't ship your real settings file — keep a blank template and put live values in your host. |
| `process.env` not found (`DC-ENVSPLIT`) | `src/server.ts:0 — no env-based config found (searched: src/**)` · needs-check | Verify the platform injects config; centralize env reads. | Couldn't find environment-based settings — fine if your host injects them; double-check. |
| Hardcoded path (`DC-HARDCODE-PATH`) | `pipeline.py:7 — absolute dev path /Users/me/data hardcoded` · confirmed | Read paths from env/config; no machine-specific absolute paths in source. | You've got a path to your own laptop baked in — it won't exist on the server. Read it from a setting. |
| Hardcoded host, ungated (`DC-HARDCODE-HOST`) | `api.ts:7 — http://localhost:3000 as sole API base (no env fallback)` · needs-check | Move to env-derived config; keep the literal only as an env-gated fallback. | A "localhost" address is hardwired in — it won't work once deployed. Read it from a setting. |
| Dev server as entrypoint (`DC-DEVSERVER`) | `Dockerfile:18 — CMD npm start → next dev (dev server in prod image)` · confirmed | Use `build` then `start`/`next start`; set `NODE_ENV=production`. | Your deploy runs the *development* server — switch it to the built/production command. |
| `NODE_ENV` not production (`DC-NODEENV`) | `Dockerfile:0 — no ENV NODE_ENV=production (searched: Dockerfile)` · needs-check | Most hosts default to production; set `ENV NODE_ENV=production` explicitly if yours doesn't. | Probably fine — most hosts run production by default; confirm yours does. |
| Build step missing (`DC-BUILD`) | `package.json:6 — TS/bundler present but no build script` · needs-check | Add a `build` step or confirm the host builds; verify the prod artifact. | Looks like the build step is missing — fine if your host builds for you; double-check. |
| Image runs as root (`DC-IMAGE-ROOT`) | `Dockerfile:0 — no USER directive; container runs as root (searched: Dockerfile)` · confirmed | Add a non-root `USER`; set k8s `runAsNonRoot`. | Your container runs as the all-powerful "root" user — add a normal user so a break-in is contained. |
| Unpinned base image (`DC-IMAGE-TAG`) | `Dockerfile:1 — FROM node:latest (unpinned)` · needs-check | Pin to a digest or explicit version for reproducibility. | Pin your base image to a fixed version so builds don't change under you. |
| Source maps in prod (`DC-SOURCEMAP`) | `next.config.js:4 — productionBrowserSourceMaps: true` · confirmed | Disable prod source maps unless intentionally publishing them. | Your readable source code is shipped to browsers — turn off production source maps. |
| Verbose log level (`DC-LOGLEVEL`) | `logging.py:3 — logging.basicConfig(level=logging.DEBUG)` · confirmed | Default to INFO/WARN in prod; drive level from env. | Logs are set to the noisiest level — set them to normal for production. |
| CORS reflected + credentials (`DC-CORS-CREDS`) | `server.js:9 — cors({origin:true, credentials:true}) reflects origin (CWE-942)` · confirmed | Set an explicit origin allowlist; never reflect origin with credentials; no suffix/substring matching. | Any website can talk to your API as your logged-in users — lock it to your own domain(s). |
| CORS public, no creds (`DC-CORS-PUBLIC`) | `server.js:9 — cors() wildcard, no credentials (public API)` · needs-check | Fine if the API is intentionally public; restrict if responses are sensitive. | Your API is open to all sites — fine if it's meant to be public; lock it down if it isn't. |
| Missing headers (`DC-HEADERS`) | `server.js:0 — no effective helmet()/CSP/HSTS (searched: app source)` · needs-check | Register `helmet()` **before** routes / framework secure-defaults; verify the edge isn't already setting them. | No standard browser-safety headers found in your code — verify your host/CDN adds them, or add them. |

Rules carried from the meta design:
- A finding may be `fatal` (and hard-cap the verdict) **only if `confirmed` AND reachable from the
  effective entrypoint** (Section 0). Every `needs-check` finding is "likely / couldn't verify —
  check X" and capped at `serious` (the `DC-ENVSPLIT` and `DC-IMAGE-TAG` rows capped at `minor`).
- Hardcoded-**secret** values are out of scope → defer to the secrets module. This module owns
  hardcoded non-secret **config** and structural deploy defects. tfstate/`.npmrc`-with-tokens are
  secrets-module territory (they hold credentials) — do not duplicate; if seen, note "looks
  credential-bearing → see secrets findings."
- If the CORS sub-gate fails (no browser-facing server), emit the CORS N/A line and run the rest of
  the vertical. Security headers are gated per-header/per-document-type (Section 1), not by server
  ownership, so a static site still gets CSP/clickjacking checks.
