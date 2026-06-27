# Observability

Key: `observability`. Evidence schema (pinned in SKILL.md, reused verbatim):
`"<path>:<line> — <one-line description>"` plus `confidence: confirmed | needs-check`.

Scope: **error tracking** (Sentry/Bugsnag/Rollbar/Airbrake/Raygun/Honeybadger/sentry-sdk and
equivalents), **operational logging** (a leveled logger vs raw `console.log`/`print`, or none at
all), **health-check endpoints** (shallow liveness vs dependency-aware readiness), and
**APM / tracing** (OpenTelemetry / vendor agents — most advisory).

**Tier scope (set by tiers.md).** Observability findings **gate the verdict at every applicable
tier** (Launch-ready and Scale) — there is no tier where a finding is emitted yet ignored. What
changes by tier is the **severity cap**: at **Launch-ready** every finding is **capped at `minor`**
(so it can cost a *perfect* "Ready to launch" → Almost there, but never floors at "Not yet"/"Do not
launch"); at **Scale** a finding can reach **`serious`** (→ Not yet). At **Hobby/Demo** the whole
vertical is **N-A** (nothing emitted). Emit Launch-ready findings as `minor` + the banner
`"Observability is advisory at Launch-ready — capped at minor: costs a perfect Ready (→ Almost there), never floors at Not yet."` Advisory =
severity-capped, NOT verdict-invisible. **No
observability finding is ever `fatal`.**

**Supported languages:** JS/TS and Python have mechanical detectors. For others, emit
`Observability deep checks: limited — only JS/TS and Python have mechanical detectors; <lang> not analyzed.`

**Ownership (this module is the canonical owner of):** error tracking / Sentry / error-reporting
integrations, operational logging presence, **health / readiness / liveness endpoints**, and
APM/tracing wiring — per the SKILL.md ownership matrix ("Error tracking / Sentry / health /
readiness endpoint → `observability`"). Other modules that notice these facts cross-reference an
`id` emitted here and do NOT add their own `findings[]` row.

**Ownership (do NOT emit here — cross-reference the owner instead):** swallowed/empty catches →
`error-handling` §E; sensitive data in logs/trackers (passwords, tokens, `Authorization`, request
bodies, PII) → `input-data-safety` (the single canonical owner); a real provider
**credential** (a secret token, not a public DSN) → `secrets`. Cross-reference these; never
re-emit them.

---

## 1. Applies when

Applies when a **server-capable deployable** is present and **used** — a server framework
(Express, Fastify, Koa, NestJS, Next.js route handlers / server components, Flask, FastAPI, Django,
aiohttp, Starlette), a stdlib server (`http.createServer`, Python `http.server`), a long-running
worker, or a serverless function set — for **Scale** gating. At **Launch-ready** it runs but is
advisory; at **Hobby/Demo** it is whole-vertical N-A.

**"Imported AND used"** = the framework import identifier appears outside the import line (an
`app.get`/`@app.route` decorator, `new Framework()`, `createServer(...)`, an exported handler).
Import present but usage unclear → applies, findings `needs-check`.

**Per-deployable (not repo-wide).** Assess each deployable service separately — one instrumented
service does NOT make an uninstrumented sibling pass. A deployable = each server entrypoint /
package with its own start command, Dockerfile, serverless function, or workspace manifest. Emit
findings and N/A notes **per service**.

**Reachability gate before `confirmed`.** Run detectors over reachable application source only. A
hit (or a pass signal) from these is `needs-check` or dropped, never `confirmed`: `__tests__/`,
`*.test.*`, `*.spec.*`, `tests/`, `fixtures/`, `mocks/`, `e2e/`, `*.example.*`, `examples/`,
`*.sample`, `vendor/`, `dist/`, `build/`, `.next/`, `out/`, `*.min.js`, generated code,
`migrations/`, lockfiles, docs.

**N/A wording:**
- No server-capable deployable (static site / SPA with no API / SSG with no functions):
  `N/A — No server/backend deployable detected (static site); observability not applicable.`
- Hobby/Demo tier: `N/A — Hobby/Demo tier; observability is skipped (not gating).`
- Launch-ready: surface findings as `minor` + the advisory banner above.
- Health, no dependency (per service): `N/A — No backing dependency detected for <service>; a shallow liveness 200 is acceptable.`
- Platform-owned health (serverless / Vercel-Netlify functions / Lambda / Cloud Run with platform probes): `N/A — <target> manages health checks at the platform layer; an app-level route is optional.`

Ambiguous (framework imported, route wiring unclear) → applies, findings `needs-check`.

---

## 2. What to look for

Each pattern is `provable` (static read) or `needs-check` (runtime / dashboard / env / deployment
config — capped at `serious`, never a silent hard-cap). **Nothing here is `fatal`.**

### A. Error tracking

| # | Signal | Tag | Method |
| --- | --- | --- | --- |
| A1 | **No error-tracking integration for a service** — no server-capable provider in **direct** deps AND no provider application import/config in source | provable (repo) | parse **direct** deps (not lockfile-only) + grep provider imports. Report "no repo-managed error tracking"; runtime coverage `needs-check` (agents/sidecars are external) |
| A2 | **SDK present but never initialized** (dead dep) | needs-check | regex init signatures; report "SDK present, init not found — verify it isn't aliased/wrapped/in a bootstrap file". A whole-repo negative is not proof of absence |
| A3 | **DSN hardcoded as a string literal** | provable | init `dsn:` arg is a literal. **Sentry DSN is public by design → `minor` hygiene, self-contained.** NOT escalated to secrets. A real provider **credential** (Bugsnag/Rollbar/APM token) → secrets, not here |
| A4 | **Init present but disabled/inert** — `enabled:false`, empty/missing DSN, `tracesSampleRate:0` w/ no error capture, `defaultIntegrations:false`, dev-only guard | needs-check | inspect the init **config object**; report "initialized but appears disabled/dev-only — confirm it runs in prod" |
| A5 | **Capture not wired to the framework** — init present but the error handler/instrumentation is missing | provable (known fw) / needs-check | Express/Fastify/Connect: `Sentry.setupExpressErrorHandler(app)` / `Sentry.Handlers.errorHandler()` mounted after routes. Next.js: `instrumentation.ts` + `onRequestError`. Absent → "SDK initialized but error handler not wired; uncaught errors may not be reported" |
| A6 | **Full-stack: only one side instrumented** | needs-check | detect server init by import+init in `instrumentation.ts` / `hooks.server.ts` (SvelteKit) **and** the legacy `sentry.server.config.*` filename. SDK v8+ moved server init to `instrumentation.ts` and deprecated `sentry.server.config.js` → legacy-filename-only false-positives, so `needs-check` |
| A7 | **DSN/env set in prod; alerts configured** | needs-check | NOT in repo → emit the out-of-repo sentinel `repo:0 — out-of-repo verification required: provider → Settings → Alerts has ≥1 rule; DSN env var set in deploy env`. Convey "couldn't verify" via `confidence: needs-check` + this evidence text |

**Provider signatures (extensible, keep an unknown-provider path).** Server-capable JS/TS:
`@sentry/node`, `@sentry/nextjs`, `@sentry/bun`, `@sentry/aws-serverless`, `bugsnag`/`@bugsnag/js`,
`rollbar`, `@airbrake/node`, `raygun`, `@honeybadger-io/js`. Python: `sentry-sdk`, `bugsnag`,
`rollbar`, `airbrake`, `honeybadger`. Cloud/agents: GCP Error Reporting, AWS CloudWatch/X-Ray,
Azure Monitor, custom OTel error exporters. **Browser-only** packages (`@sentry/browser`,
`@sentry/react`, `LogRocket`) do NOT satisfy **backend** error tracking — require a server-capable
package + server-side usage. A recognizable but unlisted error reporter → "error reporting present
(unrecognized provider); coverage needs-check", NOT an A1 "no error tracking".

**Init signatures.** `Sentry.init(`, `sentry_sdk.init(`, `Bugsnag.start(`/`bugsnag.configure(`,
`Rollbar(`/`rollbar.init(`, `Airbrake.Notifier(`, `Honeybadger.configure(`. Also match aliases
(`import * as Sentry`; `const S = Sentry; S.init(`), wrapper functions (`initObservability()`
calling a provider init), bootstrap files (`instrumentation.ts`, `sentry.*.config.*`), preload
flags (`--import`, `-r`), env auto-instrumentation, and generated instrumentation. A single grep
miss ≠ proof of absence → `needs-check`.

**Error-tracking PASS bar.** Server-capable provider in **direct** deps **AND** an application init
(not test/generated) **AND** DSN/credential from env **AND** (known framework) the error
handler/instrumentation wired (else A5). Everything beyond code (env set, alerts on, delivery) is
`needs-check`/Unknown — the code-side state is "code-side configured", never "telemetry confirmed".

### B. Operational logging

| # | Signal | Tag | Method |
| --- | --- | --- | --- |
| B0 | **No operational logging at all** — no leveled logger AND no raw log calls in server source | provable | server with zero `logger.*` AND zero `console.*`/`print(` in handlers → "no operational logging; nothing to debug from" |
| B1 | **Server logs exclusively via raw `console.*` / `print`** — no leveled logger | needs-check | grep raw log calls + absence of a logger import **in server files** (below). **`console.error`/`console.warn` ARE leveled output** — using them is not "no logger". Report confirmed occurrences with production/test exemptions; biased neither way |
| B2 | **Leveled logger present** (pass) — JS/TS `pino`/`winston`/`bunyan`/`log4js`/`tslog`; Python **stdlib `logging`** (`import logging; getLogger`), `structlog`, `loguru`, `python-json-logger` | provable | deps + import/usage grep. **stdlib `logging` counts** — a Django/Flask app using it is NOT a B1 fail |
| B3 | **Logger present but not structured/JSON** | needs-check | leveled ≠ structured; check for a JSON formatter (`winston.format.json()`, `python-json-logger`, `structlog` JSON renderer, `pino` default). Absent → "leveled but not structured/JSON — harder to search at scale" |

**"Server file" rule (replaces undefined "server dirs").** A file is server code if it imports a
server framework / stdlib server / DB client / queue client (or is a serverless handler / worker
entrypoint) AND is NOT under `test/`, `tests/`, `scripts/`, `migrations/`, `*.config.*`, or an
excluded root. `print()`/`console.log` in `scripts/`, management commands, migrations, or CLI
entrypoints is **fine** — not flagged. Server-attribution unconfirmable → B1 `needs-check`.

**Severity ceiling.** `console.*`-with-no-logger is **at most a hygiene `minor`** (it doesn't lose
data like a swallowed error — that's `error-handling` §E). It reaches `serious` only as B0 at Scale.

### C. Health check (liveness vs readiness — separated)

| # | Signal | Tag | Method |
| --- | --- | --- | --- |
| C1 | **No health route for a service** | needs-check (unless a framework idiom is confidently matched) | reconstruct routes per framework + fuzzy fallback (path contains `health\|ready\|live\|status\|ping`); also inspect deployment probe config (k8s `livenessProbe`/`readinessProbe`, Docker `HEALTHCHECK`, platform manifest). No confident match → "no health route found" |
| C2 | **Shallow liveness only, service has deps, no readiness** | provable | static 200 / `{ok:true}` is a **valid liveness** check; a gap only if it's the sole probe AND the service has deps AND there's no readiness route. Forcing DB access in liveness causes restart cascades — keep liveness shallow |
| C3 | **Readiness verifies real dependencies** (pass) | provable (per-dep) / needs-check (delegated) | read the handler **and any helper it calls** (don't search only the body): a real dependency call per critical dep + structured return |
| C4 | **Readiness misses a critical dep** — checks DB but not queue/cache/broker/upstream | needs-check | derive critical deps from the service's imports/clients; readiness should cover those whose absence breaks the service → "readiness checks DB but not <queue/cache>; confirm coverage" |
| C5 | **Dependency ping has no timeout / no failure path** | needs-check | a dep call + status object ≠ timeout handling or a non-2xx on failure; check for an explicit timeout and a 5xx/503 failure branch |

**Route idioms (per framework, not one regex).** Express `app.get('/healthz'`/`router.get`;
Fastify `fastify.get`; NestJS `@Get('health')`; Koa router; Flask `@app.route('/health')`; FastAPI
`@app.get('/health')`; Django `path('health/'`; gRPC health service; + deployment probe config.
Path set: `/health`, `/healthz`, `/ready`, `/readyz`, `/livez`, `/live`, `/status`, `/ping`,
`/_health`, `/api/health`, `/api/v1/health`, `/.well-known/health`, + fuzzy fallback. A found route
may be unmounted/authenticated/dead/absent from the artifact → **code presence `confirmed`,
operational reachability `needs-check`**.

**Health PASS bar.** Shallow liveness **AND** (if the service has deps) a readiness route pinging
critical deps with timeouts + a failure path. No deps → shallow 200 is the pass (N/A).
Serverless/platform-managed → platform-owned N/A.

### D. APM / tracing (most advisory)

| # | Signal | Tag | Method |
| --- | --- | --- | --- |
| D1 | **No repo-managed tracing** — none of `@sentry/tracing`/Sentry `tracesSampleRate`, `dd-trace`, `@opentelemetry/sdk-node`, `newrelic`, `elastic-apm-node` (Py: `opentelemetry-sdk`, `ddtrace`, `elastic-apm`, `newrelic`) | provable (repo) / needs-check (runtime) | direct deps + source import. Absence ≠ no tracing (agents/sidecars/eBPF/env auto-instr/platform are external) → "no repo-managed tracing"; runtime `needs-check` |
| D2 | **APM dep present, not initialized** | needs-check | no `tracesSampleRate`/`new NodeSDK().start()`/`TracerProvider`/preload flag/env auto-instr/wrapper. Naive regex misses these → `needs-check` |
| D3 | **APM agent reporting in prod** | needs-check | NOT in repo → emit the out-of-repo sentinel `repo:0 — out-of-repo verification required: APM vendor dashboard shows traces arriving`. `confidence: needs-check` |

### E. Uptime monitoring

| # | Signal | Tag | Method |
| --- | --- | --- | --- |
| E1 | **No external uptime monitor on the health route** | needs-check | NOT in repo (UptimeRobot / Better Stack / Pingdom) → emit the out-of-repo sentinel `repo:0 — out-of-repo verification required: an uptime monitor pings your health endpoint`. `confidence: needs-check` |

---

## 3. Per-tier severity table

Cells = `fatal | serious | minor | N-A`. **No row is ever `fatal`.** Findings **gate at every
applicable tier**; the tier sets the **severity cap** — `minor` at Launch-ready (advisory: still
gates → at most Almost there, never Not yet), up to `serious` at Scale, and the whole vertical is
`N-A` at Hobby. By the SKILL.md verdict function an advisory `minor` can cost a *perfect* "Ready to
launch" (→ Almost there) but can **never** floor at "Not yet" / "Do not launch". Advisory = severity-capped, NOT
verdict-invisible. **Hobby is whole-vertical N-A**. `needs-check` rows are capped at `serious` and marked †.

| Finding | Hobby / Demo | Launch-ready (advisory) | Scale / Commercial | Confidence |
| --- | --- | --- | --- | --- |
| No error-tracking integration for a service (A1) | N-A | minor | **serious** | confirmed (verdict claim = "no repo-managed tracker"; runtime-coverage rider goes in evidence text) |
| SDK present but never initialized — dead dep (A2) † | N-A | minor | serious | needs-check |
| DSN hardcoded as string literal — public-by-design (A3) | N-A | minor | minor | confirmed |
| Init present but disabled / dev-only / inert (A4) † | N-A | minor | serious | needs-check |
| Capture not wired to framework error handler (A5) | N-A | minor | serious | confirmed when the framework is known; needs-check otherwise (one enum per finding) |
| Full-stack: only one side instrumented (A6) † | N-A | minor | serious | needs-check |
| No operational logging at all on a server (B0) | N-A | minor | **serious** | confirmed |
| Server logs only via raw console.*/print (B1) † | N-A | minor | minor | needs-check |
| Logger present but not structured/JSON (B3) † | N-A | minor | minor | needs-check |
| No health route found for a service (C1) † | N-A | minor | serious | needs-check |
| Shallow liveness only, has deps, no readiness (C2) | N-A | minor | minor | confirmed |
| Readiness misses a critical dep (C4) † | N-A | minor | minor | needs-check |
| Readiness ping has no timeout / no failure path (C5) † | N-A | minor | minor | needs-check |
| No repo-managed APM / tracing (D1) | N-A | minor | minor | confirmed (verdict claim = "no repo-managed tracing"; runtime rider goes in evidence text) |
| APM dep present, not initialized (D2) † | N-A | minor | minor | needs-check |
| Out-of-repo / not-observable (A7 alerts+env, D3, E1 uptime) † | N-A | minor | serious | needs-check |

Notes:
- **Launch-ready is advisory** (every cell `minor`) per tiers.md ("observability advisory").
  Precisely: an observability finding at Launch-ready is **capped at `minor`**, so by the SKILL.md
  verdict function it can cost a *perfect* "Ready to launch" (→ Almost there) but can **never** floor
  the verdict at "Not yet" or "Do not launch". "Advisory" = severity-capped, NOT verdict-invisible.
  A missing Sentry never floors the verdict (never Not yet / Do not launch); as a `minor` it costs
  a perfect "Ready to launch" (→ Almost there).
- **`needs-check` findings are emitted at their cell severity** (mostly `minor`, up to `serious` at
  Scale) and handled by the existing verdict function: a `minor` blocks a clean Ready
  (→ Almost-there), a `serious` floors at Not-yet. There is **no separate "Unknown" verdict input
  and no `status` field** — "unknown / unverifiable" is conveyed by `confidence: needs-check` plus
  the evidence text, never by an extra field on the closed `findings[]` object.
- **A3 is `minor` at Launch-ready/Scale and `N-A` at Hobby** (the whole vertical is N-A at Hobby),
  self-contained — a Sentry DSN is public by design (it ships in
  client bundles); same reasoning the secrets module applies to Stripe `pk_` / Supabase anon keys.
  No secrets escalation. A real provider credential → secrets.
- Swallowed errors are **not** here — owned by `error-handling` §E.
- Every † row is capped at `serious` regardless of tier.

---

## 4. Calibrated examples

**Example 1 — SDK installed, never initialized (dead dependency, needs-check).**
```ts
// package.json: "@sentry/node": "^8.x"
// nowhere (after checking aliases/wrappers): Sentry.init({ dsn: process.env.SENTRY_DSN })
```
→ **serious † at Scale** (minor advisory at Launch-ready, N-A at Hobby) — A2. The dep is dead
weight; errors aren't captured. `needs-check` — a whole-repo negative can't be fully proven (init
may be aliased/wrapped/in a bootstrap file). We require import AND init, not a deps entry — but we
don't assert absence from one grep miss.

**Example 2 — initialized but no errors reported (the dead-but-initialized trap, provable).**
```ts
Sentry.init({ dsn: process.env.SENTRY_DSN })   // init present
// Express app — Sentry.setupExpressErrorHandler(app) is never called
```
→ **serious at Scale** (minor at Launch-ready) — A5. The import-AND-init triad is satisfied, yet
uncaught route errors never reach Sentry because the framework error handler isn't wired. Statically
provable for a known framework. Fix: `Sentry.setupExpressErrorHandler(app)` after routes (or
`instrumentation.ts` + `onRequestError` for Next.js).

**Example 3 — hardcoded DSN is hygiene, not a secret (minor).**
```ts
Sentry.init({ dsn: "https://abc123@o45.ingest.sentry.io/678" })   // tracked file
```
→ **minor at Launch-ready/Scale, N-A at Hobby** (whole vertical) — A3. A Sentry DSN is public by design (it's embedded in the browser SDK,
shipped to every visitor); worst case is event spoofing / quota abuse, not data access. Move it to
`process.env.SENTRY_DSN` for config cleanliness. **Not** escalated to secrets and **not** "rotate
now" — same as Stripe `pk_` / Supabase anon keys. A real Bugsnag/Rollbar **server token** in source
IS a secret → that's the secrets module's finding.

**Example 4 — liveness vs readiness (pass; don't conflate).**
```js
app.get('/livez', (req, res) => res.sendStatus(200))            // liveness — correct, shallow
app.get('/readyz', async (req, res) => {                        // readiness — deps + timeout + 503
  try { await db.query('SELECT 1'); await redis.ping() }
  catch { return res.status(503).json({ status: 'down' }) }
  res.json({ status: 'ok', db: 'up', cache: 'up' })
})
```
→ **pass** (C2 liveness + C3 readiness). Shallow `/livez` is the **right** liveness check — a DB
call in liveness causes restart cascades when the DB blips. `/readyz` pings critical deps, has a
failure path (503), returns a status object. If the service also used a queue and `/readyz` checked
only the DB → **C4 needs-check**. No dependencies at all → a shallow 200 alone is the pass (N/A).

**Example 5 (honesty anchor) — the dashboard you cannot see (needs-check).**
Repo: `Sentry.init({ dsn: process.env.SENTRY_DSN })`, handler wired, env-configured. Whether
`SENTRY_DSN` is set in prod, whether alerts exist, and whether traces arrive are **not in the repo**.
→ emit a `confidence: needs-check` finding (not a Pass) with the out-of-repo sentinel as evidence:
`repo:0 — out-of-repo verification required: provider → Settings → Alerts has ≥1 rule; SENTRY_DSN set
in deploy env; an uptime monitor pings the health route`. Code-side state is "code-side configured",
never "telemetry confirmed working". No `status` field — the "couldn't verify" sense lives in
`confidence: needs-check` + this evidence text.

---

## 5. Evidence + fix

Evidence = `"<path>:<line> — <one-line description>"` + `confidence: confirmed | needs-check`.
The `findings[]` object is CLOSED (exactly `id / severity / confidence / evidence / rule / fix`):
there is **no `status` field**. A `needs-check` item conveys "couldn't verify / unverifiable"
through `confidence: needs-check` plus the evidence text — never an extra field. For a fact that is
only verifiable off-repo, the evidence is the deterministic out-of-repo sentinel
`repo:0 — out-of-repo verification required: <what to check>`, never a pathless free-text string.

**Absence-finding citation.** An absence (no SDK, no logger, no health route) has no offending line.
Cite the **service manifest + searched roots** with no line (or `:0`), e.g.
`services/api/package.json:0 — no error-tracking provider in deps (searched services/api/src, excl. tests/examples)`.
Emit **one absence finding per deployable service** so re-runs are deterministic. Never fabricate a
`file:line` for something that isn't there.

**Evidence examples (provable):**
- `services/api/package.json:0 — no error-tracking provider in deps and no init in source (searched services/api/src, excl. tests/examples); runtime sidecar/agent coverage unverifiable` · confirmed (A1) — one confidence enum (`confirmed`), the runtime-coverage rider lives in the evidence text, not a second confidence
- `services/api/package.json:0 — @sentry/node in deps but no Sentry.init() found (checked aliases/wrappers); searched services/api/src` · needs-check (A2)
- `src/instrument.ts:8 — Sentry DSN hardcoded as a literal; public by design — move to env for config cleanliness` · confirmed (A3)
- `src/app.ts:0 — Sentry init present but setupExpressErrorHandler not wired; uncaught route errors won't be reported` · confirmed (A5)
- `services/worker/src:0 — no operational logging (no logger import, no log calls) in a server service` · confirmed (B0)
- `src/server.ts:41 — server uses raw console.log; no leveled logger (pino/winston/stdlib logging) imported` · needs-check (B1)
- `src/routes/health.ts:3 — /healthz returns static 200; valid liveness, but service has a DB and no readiness route` · confirmed (C2)

**Evidence examples (needs-check, out-of-repo sentinel — never pathless free text):**
- `repo:0 — out-of-repo verification required: Sentry → Settings → Alerts has ≥1 alert rule` · needs-check (A7)
- `repo:0 — out-of-repo verification required: deploy env (Vercel/Fly/Railway) has SENTRY_DSN set in prod` · needs-check (A7)
- `repo:0 — out-of-repo verification required: an uptime monitor (UptimeRobot / Better Stack) pings your health endpoint` · needs-check (E1)

Fix wording adapts to comm level (Q5: senior → file:line + exact fix; non-technical → plain).

| Finding | Fix (non-technical) | Fix (senior) |
| --- | --- | --- |
| A1 no error tracking | "Right now, if your app crashes for a user, you'll never find out. Add Sentry — it emails you when something breaks." | "Add a server-capable error tracker (`@sentry/node` / `sentry-sdk`), `Sentry.init({ dsn: process.env.SENTRY_DSN })` at boot, and wire the framework error handler." |
| A2 dead dep | "Sentry is installed but switched off — turn it on so it actually catches errors." | "Wire `Sentry.init()` at process start; dep present, init not found (verify it isn't aliased/wrapped)." |
| A3 hardcoded DSN | "Your Sentry address is in the code. It's not a password (safe to be public), but it's tidier to move it into a setting." | "Move the DSN to `process.env.SENTRY_DSN` for config cleanliness. It's a public client identifier — no rotation/breach (a real provider token → secrets)." |
| A4 disabled init | "Sentry looks turned off in your settings — make sure it's actually running in production." | "`enabled:false`/empty DSN/`tracesSampleRate:0`/dev-only guard — confirm it's active in prod." |
| A5 handler not wired | "Sentry is on but not connected to your web server, so crashes still slip by — connect it." | "Mount `Sentry.setupExpressErrorHandler(app)` after routes (Express) or add `instrumentation.ts` + `onRequestError` (Next.js); init alone doesn't capture uncaught errors." |
| A6 one-side init | "Sentry covers only part of your app — make sure both the front and back ends report errors." | "Add the missing side's init (`instrumentation.ts` / `hooks.server.ts` for server; client config for browser)." |
| B0 no logging | "Your server keeps no record of what happens — add a logger so you have something to look at when it breaks." | "Add a leveled logger (`pino`/`winston` or stdlib `logging`) and log at request/error boundaries." |
| B1 console.log only | "Your server uses basic print statements — a proper logger lets you search and filter what happened." | "Replace raw `console.log` in server files with `pino`/`winston` (or stdlib `logging`/`structlog`). `console.error`/`warn` already count as leveled." |
| B3 not structured | "Your logs are plain text — switching to a structured (JSON) format makes them searchable as you grow." | "Configure a JSON formatter (`winston.format.json()` / `python-json-logger` / `structlog` JSON renderer)." |
| C1/C2/C3 health | "Add a simple 'is it alive' page, and a 'is it ready' page that checks your database — so your host knows when you're really down." | "Keep liveness shallow (200); add a readiness route that pings critical deps (DB/cache/queue) with timeouts and a 503 failure path. No DB access in liveness." |
| C4 readiness gap | "Your readiness check looks at the database but not your other services — check those too." | "Extend readiness to cover the queue/cache/broker/upstream the service needs." |
| C5 no timeout | "Your health check could hang if a service is slow — give it a time limit and a clear 'down' answer." | "Add a timeout to each dependency ping and return 503 on failure." |
| D1 no tracing | "There's no performance tracing — optional now, useful once you have real traffic." | "Add `@opentelemetry/sdk-node` or a vendor APM if you need request tracing (repo-managed; agents/sidecars are also valid runtime sources)." |
| D2 APM not init | "A tracing tool is installed but not started — turn it on if you want traces." | "Initialize the SDK (`new NodeSDK().start()` / preload flag / env auto-instrumentation)." |
| A7/D3/E1 out-of-repo | "I can't see your dashboards from the code — log in and confirm alerts are on, the key is set in production, and something is watching your uptime." | "Verify DSN set in prod env + ≥1 alert rule + an uptime monitor on the health route (out-of-repo)." |

**Honesty floor:** no observability finding is `fatal`. `needs-check` rows (A2, A4, A6, B1, B3, C1,
C4, C5, D2, and all out-of-repo A7/D3/E1) are reported as "likely / couldn't verify — check X" and
capped at `serious`; they never silently hard-cap the verdict.

---
