# Observability — vertical module design

Key: `observability`
Module file: `.claude/skills/production-scan/references/observability.md`
Status: REVISED (reviews folded)
Date: 2026-06-26
Contract: `references/_TEMPLATE.md` (5 sections, in order). Tiers: `references/tiers.md`.
Research verdict: **adapt**, coverage **partial**.

This doc specifies how the `observability` module fills the 5-section `_TEMPLATE.md` contract.
Vertical scope: **error tracking** (Sentry/Bugsnag/Rollbar/Airbrake/Raygun/Honeybadger/sentry-sdk
and equivalents), **operational logging** (a leveled logger vs raw `console.log`/`print` with no
operational logging at all), **health-check endpoints** (liveness vs dependency-aware readiness),
and **APM / tracing** (OpenTelemetry / vendor agents — the most advisory). Three framing notes,
all carried into the module:

1. **Tier scope is set by tiers.md, not by this module.** Per `references/tiers.md`, observability
   (error tracking + logging) enters scope at **Scale / Commercial**; at **Launch-ready** it is
   **advisory** and at **Hobby/Demo** it is skipped. This module therefore **only emits
   verdict-gating (`serious`) findings at Scale**. At Launch-ready every cell is `minor` or `N-A`
   (advisory, non-gating); at Hobby every cell is `N-A`. This is the single largest fix from the
   reviews — the prior draft rated A1/A2/A3 `serious` at Launch-ready, directly contradicting the
   tier contract.
2. **Honesty rule.** Each signal is classified `provable` (static read) or `needs-check`
   (runtime/dashboard/env, outside the repo). No observability finding is ever `fatal` — these are
   operational risks; the worst (no error tracking on a Scale app) is `serious`. `needs-check` rows
   are capped at `serious` and marked †, exactly as the secrets / error-handling modules do.
3. **Ownership boundaries (no double-counting).** Swallowed/empty catches belong to
   **`error-handling` §E** (it has the richer detector). Sensitive data sent to logs/trackers
   belongs to **`error-handling` (error-path logging)** and **`input-data-safety`**. A hardcoded
   Sentry DSN is **not** a real secret (public by design) — it stays a self-contained `minor` here
   and is **not** escalated to `secrets` (whose corpus has no DSN rule). These boundaries are stated
   in the module so the executor never emits the same line twice.

### Why adapt, not invoke (reuse of borrowed rules)

`eslint-plugin-sentry` only fires once Sentry is *already imported*, so it structurally cannot
detect the **absence** of observability — the exact thing a pre-launch scan cares about. We reuse
the detection *shapes* (import-AND-init triad, Sentry/OTel SDK signatures, the
`console.log`-only smell) as LLM-executed checklist rules, not by wrapping the linter. What the LLM
pass adds: **cross-file reasoning** (dep AND application import AND init AND env-config AND a wired
error handler), **polyglot coverage** (JS/TS + Python in one pass), an **extensible provider list**
(an unknown-provider path, not a closed allowlist), and **deployable-by-deployable** evaluation in a
monorepo.

**Supported languages:** JS/TS and Python have mechanical detectors. For other languages the
vertical still applies but emits a coverage-limitation note rather than claiming detection it can't
perform.

---

## 1. Applies when

**Applies when** a **server-capable deployable** is present and used — a server framework
(Express, Fastify, Koa, NestJS, Next.js route handlers / server components, Flask, FastAPI,
Django, aiohttp, Starlette), a stdlib server (`http.createServer`, Python `http.server`), a
long-running worker, or a serverless function set — **AND** the chosen tier is **Scale /
Commercial** for gating. At **Launch-ready** the vertical runs but is **advisory** (findings
surface, never gate). At **Hobby/Demo** the whole vertical is **N-A**.

A framework counts only if **imported AND used** (a route handler / a listening server / a
serverless handler signature in non-dead code), not merely present in a manifest. "Used" =
the import identifier appears outside the import line (an `app.get`/`@app.route` decorator, a
`new Framework()`, a `createServer(...)`, an exported handler). Import present but usage unclear →
applies, findings `needs-check`.

**Per-deployable evaluation (per Codex).** Observability is assessed **per deployable service**,
not repo-wide. In a monorepo / multi-service repo, one instrumented service does **not** make an
uninstrumented sibling pass. A "deployable" = each detected server entrypoint / package with its
own start command, Dockerfile, serverless function, or workspace `package.json`/`pyproject.toml`.
Emit findings (and the per-service N/A note) **per service**.

**Included roots & exclusions (per Codex).** Detectors run only over **reachable application
source**. Never treat a hit (or a pass signal) from these as `confirmed`: `__tests__/`,
`*.test.*`, `*.spec.*`, `tests/`, `fixtures/`, `mocks/`, `e2e/`, `*.example.*`, `examples/`,
`*.sample`, `vendor/`, `dist/`, `build/`, `.next/`, `out/`, `*.min.js`, generated code,
`migrations/`, lockfiles, docs. A health route or logger found only in test/example/generated code
does not satisfy a pass; an init found only there is `needs-check` ("found in non-production path —
confirm it ships").

**N/A conditions (first-class, each shown in the report with its reason):**

- **No server-capable deployable** (pure static site, SPA with no API, SSG with no functions) →
  whole vertical N/A:
  `N/A — "No server/backend deployable detected (static site); observability not applicable."`
- **Below Scale tier** → advisory, non-gating (still surfaced):
  - Hobby/Demo: `N/A — "Hobby/Demo tier; observability is skipped (not gating)."`
  - Launch-ready: emitted as `minor` advisory findings + a banner
    `"Observability is advisory at Launch-ready — these are recommendations, not blockers."`
- **Per sub-check N/A — health check, no dependency:** if no database/cache/queue/broker/upstream
  dependency is detected for a service, that service's readiness sub-check cannot require a real
  dependency ping:
  `N/A — "No backing dependency detected for <service>; a shallow liveness 200 is acceptable."`
- **Per sub-check N/A — platform-owned health (per Codex):** for serverless / platform-managed
  targets (Vercel/Netlify functions, Lambda, Cloud Run with platform probes) the platform owns
  liveness, so a missing `/health` route is **not** a finding:
  `N/A — "<target> manages health checks at the platform layer; an app-level route is optional."`

When ambiguous (server framework imported but can't tell if a route is wired), the vertical
**applies** and findings are `needs-check` — bias toward auditing.

---

## 2. What to look for

Each pattern is tagged `provable` (confirmable from a static read) or `needs-check` (runtime /
dashboard / env / deployment-config dependent — capped at `serious`, never a silent hard-cap). No
finding here is `fatal`. Search methods are given so the run is mechanical, not vibes.

### A. Error tracking (highest priority)

| # | Signal | Tag | Search method |
| --- | --- | --- | --- |
| A1 | **No error-tracking integration for this service** — no provider package in **direct** deps AND no provider application import/config in source | provable | parse manifest **direct** deps (`package.json`/`requirements.txt`/`pyproject.toml`, NOT lockfile-only); AND grep source for any provider import (signatures below). Report "no repo-managed error tracking"; mark runtime coverage needs-check (agents/sidecars are external) |
| A2 | **SDK present but never initialized** (dead dependency) — provider package in deps but no init call found after checking aliases + wrappers | needs-check | regex for init signatures (below); if the init symbol is genuinely absent after checking aliases/wrappers → report "SDK present, init not found — verify it is initialized at boot". A whole-repo negative is only weakly provable |
| A3 | **DSN/credential hardcoded as a string literal** — `init({ dsn: "https://…@…ingest.sentry.io/…" })` instead of env | provable | regex: init call whose `dsn:`/`dsn=`/api-key arg is a string literal. **Sentry DSN = public by design → `minor` hygiene only, self-contained (NOT escalated to secrets).** A real provider **credential** (Bugsnag/Rollbar server token, an APM API key) is the secrets module's job — cross-reference, do not re-emit |
| A4 | **Init present but disabled/inert** — `enabled: false`, empty/missing DSN, `tracesSampleRate: 0` with no error capture, `defaultIntegrations: false`, or a `if (process.env.NODE_ENV === 'development')`-only guard | needs-check | inspect the init **config object**: an init call alone does not prove capture. Report "error tracking initialized but appears disabled/dev-only — confirm it runs in prod" |
| A5 | **Capture not wired to the framework** — init present, but for Express/Fastify/Connect the error handler middleware is not mounted; for Next.js the instrumentation hook is absent | provable (when framework is known) / needs-check (otherwise) | after confirming init, check for `Sentry.setupExpressErrorHandler(app)` / `Sentry.Handlers.errorHandler()` mounted after routes (Express), `app.setErrorHandler` wiring (Fastify), `instrumentation.ts` + `onRequestError` / `sentry.server.config` (Next.js). Absent → "SDK initialized but error handler not wired; uncaught errors may not be reported" |
| A6 | **Full-stack: only one side instrumented** — client init present but no server init (or vice versa) | needs-check | detect server init by import+init in `instrumentation.ts` / `hooks.server.ts` (SvelteKit) **in addition to** the legacy `sentry.server.config.*` filename. SDK v8+ moved server init to `instrumentation.ts` and deprecated `sentry.server.config.js`, so the legacy-filename-only heuristic false-positives → `needs-check` |
| A7 | **DSN/env var set in prod; dashboard + alert rules configured** | needs-check | NOT in repo → `verify this yourself: provider → Settings → Alerts; deployment env vars`. Status Unknown |

**Provider signatures (extensible, not a closed allowlist — per Codex).** Match a **server-capable**
package + a server-side import/init, and keep an **unknown-provider path**:
- JS/TS: `@sentry/node`, `@sentry/nextjs`, `@sentry/bun`, `@sentry/aws-serverless` (server-capable);
  `bugsnag`/`@bugsnag/js`, `rollbar`, `@airbrake/node`, `raygun`, `@honeybadger-io/js`. Browser-only
  packages (`@sentry/browser`, `@sentry/react`, `LogRocket`) do **not** by themselves satisfy
  **backend** error tracking — require a server-capable package + server-side usage.
- Python: `sentry-sdk`, `bugsnag`, `rollbar`, `airbrake`, `honeybadger`.
- Cloud-native / agents: GCP Error Reporting, AWS CloudWatch/X-Ray clients, Azure Monitor — and
  **custom OTel error exporters**. If a recognizable error-reporting import is present but not in
  this list, treat it as an **unknown provider** → "error reporting present (unrecognized provider);
  coverage needs-check", not an A1 "no error tracking" finding.

**Init signatures.** `Sentry.init(` / `sentry_sdk.init(` / `Bugsnag.start(` / `bugsnag.configure(`
/ `Rollbar(` / `rollbar.init(` / `Airbrake.Notifier(` / `Honeybadger.configure(`. Also match
aliased imports (`import * as Sentry`; `const S = Sentry; S.init(`), **wrapper functions**
(`initObservability()` whose body calls a provider init), framework **bootstrap files**
(`instrumentation.ts`, `sentry.*.config.*`, env auto-instrumentation / `--import`/`-r` preload
flags), and generated instrumentation. A single grep miss is **not** proof of absence → `needs-check`.

**Error-tracking PASS bar (provable side).** Server-capable provider in **direct** deps **AND** an
application init call (not test/generated) **AND** the DSN/credential from env **AND** (for a known
framework) the error handler/instrumentation wired. Missing the wiring → A5. Anything beyond the
code (env actually set, alerts on, runtime delivery) is **`needs-check` / Unknown** — the code-side
state is at best "code-side configured", never "telemetry confirmed working".

### B. Operational logging

| # | Signal | Tag | Search method |
| --- | --- | --- | --- |
| B0 | **No operational logging at all** — no leveled logger AND no raw log calls anywhere in server source | provable | a server with zero `logger.*` AND zero `console.*`/`print(` in handlers → "no operational logging; you'll have nothing to debug from". (The prior draft produced **no** finding for this case.) |
| B1 | **Server logs exclusively via raw `console.*` / `print`** — no leveled logger imported | needs-check (server-attribution) | grep raw log calls (`console\.(log\|info\|debug\|warn\|error)\(`, `^\s*print\(`) AND the absence of a logger import (below) **in files that import a server framework** and are not under the excluded roots. **`console.error`/`console.warn` ARE leveled output** — a server using them is not "no leveled logger". Confirmed occurrences are reported with production/test exemptions; biased neither way |
| B2 | **Leveled logger present** (pass evidence) — JS/TS `pino`/`winston`/`bunyan`/`log4js`/`tslog`; Python **stdlib `logging`** (`import logging; getLogger`), `structlog`, `loguru`, `python-json-logger` | provable | file-presence in deps + import/usage grep. **stdlib `logging` counts** — a Django/Flask app using `logging` is well-instrumented, not a B1 fail |
| B3 | **Logger present but not structured/JSON** — `winston`/`loguru`/stdlib `logging` emitting plain text (no JSON formatter configured) | needs-check | a leveled logger is not necessarily structured; check for a JSON formatter (`winston.format.json()`, `python-json-logger`, `structlog` JSON renderer, `pino` default JSON). Absent → "logging is leveled but not structured/JSON — harder to search at scale" |

**"Server file" — concrete, testable rule (replaces undefined "server dirs").** A file is server
code if it **imports a server framework / stdlib server / DB client / queue client** (or is a
serverless handler / worker entrypoint) AND is **not** under `test/`, `tests/`, `scripts/`,
`migrations/`, `*.config.*`, or an excluded root. `print()`/`console.log` in `scripts/`, management
commands, migrations, or CLI entrypoints is **fine** and not flagged. When server-attribution can't
be confirmed for a file, B1 is `needs-check`, not a confident fail.

**Logging severity ceiling.** `console.*`-with-no-logger is **at most a hygiene `minor`** — it does
not lose data the way a swallowed error does (that's `error-handling` §E, not here). It never
reaches `serious` except as B0 (no logging at all) at Scale.

### C. Health-check endpoint (liveness vs readiness — separated, per Codex)

| # | Signal | Tag | Search method |
| --- | --- | --- | --- |
| C1 | **No health route for a service** — no liveness/readiness route reconstructed from this service's routes | needs-check (unless framework idiom confidently matched) | reconstruct routes per framework (below) + a fuzzy fallback (path contains `health\|ready\|live\|status\|ping`). Also inspect deployment probe config (k8s `livenessProbe`/`readinessProbe`, Docker `HEALTHCHECK`, platform manifest). No route confidently matched → "no health route found", `needs-check` (a route may be mounted dynamically / via a sub-router) |
| C2 | **Liveness route exists but is shallow** — returns a static 200 / `{ok:true}` / `"OK"` | provable | read the handler: no dependency call → a valid **liveness** check (process is up). Shallow is **correct for liveness**; it is only a gap if it is the *only* probe AND the service has dependencies AND there is no readiness route |
| C3 | **Readiness verifies real dependencies** (pass evidence) — pings the service's critical deps and returns a status object | provable (per-dep) / needs-check (delegated) | read the handler **and any helper it calls** (don't search only the handler body): a real dependency call per critical dep + structured return. Forcing DB access in **liveness** is an anti-pattern (restart cascades) — keep liveness shallow, deps in readiness |
| C4 | **Readiness pings one dep but misses others** — checks DB but not the required queue/cache/broker/upstream | needs-check | derive the service's critical dependencies from its imports/clients; readiness should cover the ones whose absence breaks the service. Partial coverage → "readiness checks DB but not <queue/cache> — confirm coverage" |
| C5 | **Dependency call has no timeout / no failure path** — a readiness ping that can hang or always returns 2xx | needs-check | a dependency call + a status object does not prove timeout handling or a non-2xx on failure. Check for an explicit timeout and a failure branch that returns non-2xx |

**Route reconstruction idioms (per framework, not one regex).** Express `app.get('/healthz'`
/ `router.get`; Fastify `fastify.get`; NestJS `@Get('health')`; Koa router; Flask
`@app.route('/health')`; FastAPI `@app.get('/health')`; Django `path('health/'`; gRPC health
service; plus the deployment-probe config above. Broaden the path set beyond the prior fixed list:
`/health`, `/healthz`, `/ready`, `/readyz`, `/livez`, `/live`, `/status`, `/ping`, `/_health`,
`/api/health`, `/api/v1/health`, `/.well-known/health`, and the fuzzy fallback. A statically found
route may be unmounted / authenticated / dead / absent from the deployed artifact → **code presence
is `confirmed`, operational reachability is `needs-check`**.

**Health PASS bar.** A shallow **liveness** route **AND** (if the service has dependencies) a
**readiness** route that pings the critical deps, with timeouts and a failure path. No deps → a
shallow 200 is the pass (per-sub-check N/A). Serverless/platform-managed → platform-owned N/A.

### D. APM / tracing (most advisory)

| # | Signal | Tag | Search method |
| --- | --- | --- | --- |
| D1 | **No repo-managed tracing** — none of `@sentry/tracing`/Sentry `tracesSampleRate`, `dd-trace`, `@opentelemetry/sdk-node`, `newrelic`, `elastic-apm-node` (Py: `opentelemetry-sdk`, `ddtrace`, `elastic-apm`, `newrelic`) in direct deps/source | provable (repo) / needs-check (runtime) | file-presence in **direct** deps + source import. Absence of an SDK does **not** prove no tracing — agents, sidecars, eBPF, env auto-instrumentation, and platform instrumentation are external. Report "no repo-managed tracing"; runtime coverage `needs-check` |
| D2 | **APM dep present but not initialized** — no `tracesSampleRate`, `new NodeSDK().start()`, `TracerProvider`, preload flag, env auto-instrumentation, or wrapper init | needs-check | the init-signature list must include preload flags (`--import`, `-r dd-trace/init`), env auto-instrumentation, wrappers, and provider/version variants; a naive regex misses these → `needs-check` |
| D3 | **APM agent enabled/reporting in prod** | needs-check | NOT in repo → `verify this yourself: APM vendor dashboard shows traces`. Status Unknown |

### E. Uptime monitoring (own signal, per Codex)

| # | Signal | Tag | Search method |
| --- | --- | --- | --- |
| E1 | **No external uptime monitor on the health route** | needs-check | NOT in repo (lives in UptimeRobot / Better Stack / Pingdom) → `verify this yourself: an uptime monitor pings your health endpoint`. Status Unknown. Always `needs-check`, advisory; never gating |

### Cross-vertical ownership (do NOT emit here)

- **Swallowed / empty catches** (`catch {}`, `except: pass`) → **`error-handling` §E** owns these
  (richer detector: `no-empty`, B110/B112, S1166, bare-except, consolidation). Observability does
  **not** emit an independent finding for them.
- **Sensitive data sent to logs / error trackers** (passwords, tokens, `Authorization` headers,
  request bodies, PII) → **`error-handling` error-path logging** + **`input-data-safety`** own
  these. Observability references the risk but does not re-emit it.
- **Hardcoded provider *credential*** (a real secret token, not a public DSN) → **`secrets`**.

---

## 3. Per-tier severity table

Rows = finding type. Cells = `fatal | serious | minor | N-A`. **No observability finding is `fatal`
at any tier.** Per `references/tiers.md`, observability gates only at **Scale**; at **Launch-ready**
it is **advisory** (every cell `minor` or `N-A`, never verdict-gating); at **Hobby/Demo** the whole
vertical is **N-A**. `needs-check` rows are capped at `serious` and marked †. A **Confidence** column
makes provable-vs-needs-check mechanical for the executor (matching the secrets module).

| Finding | Hobby / Demo | Launch-ready (advisory) | Scale / Commercial | Confidence |
| --- | --- | --- | --- | --- |
| No error-tracking integration for a service (A1) | N-A | minor | **serious** | confirmed (repo); runtime needs-check |
| SDK present but never initialized — dead dep (A2) †| N-A | minor | serious | needs-check |
| DSN hardcoded as string literal — public-by-design (A3) | N-A | minor | minor | confirmed |
| Init present but disabled / dev-only / inert (A4) †| N-A | minor | serious | needs-check |
| Capture not wired to framework error handler (A5) | N-A | minor | serious | confirmed (known fw) / needs-check |
| Full-stack: only one side instrumented (A6) †| N-A | minor | serious | needs-check |
| No operational logging at all on a server (B0) | N-A | minor | **serious** | confirmed |
| Server logs only via raw console.*/print, no logger (B1) †| N-A | minor | minor | needs-check |
| Logger present but not structured/JSON (B3) †| N-A | minor | minor | needs-check |
| No health route found for a service (C1) †| N-A | minor | serious | needs-check |
| Shallow liveness only, service has deps, no readiness (C2) | N-A | minor | minor | confirmed |
| Readiness misses a critical dep (C4) †| N-A | minor | minor | needs-check |
| Readiness ping has no timeout / no failure path (C5) †| N-A | minor | minor | needs-check |
| No repo-managed APM / tracing (D1) | N-A | minor | minor | confirmed (repo); runtime needs-check |
| APM dep present, not initialized (D2) †| N-A | minor | minor | needs-check |
| Out-of-repo / not-observable (A7 alerts+env, D3, E1 uptime) †| N-A | minor (Unknown) | serious (Unknown) | needs-check |

Notes:
- **Launch-ready is advisory.** Every Launch-ready cell is `minor` (non-gating) and the report
  banners it as a recommendation, per tiers.md ("Tests / observability advisory"). The prior draft's
  Launch-ready `serious` cells are removed — they contradicted the tier contract and would have
  gated the verdict for a missing Sentry at the default tier, which tiers.md forbids.
- **Unknown / needs-check findings are emitted as the severity in their cell** (mostly `minor`, up
  to `serious` at Scale). They are **plain findings the verdict function already handles** — a
  `minor` "costs a little" (can't be a clean Ready, lands Almost-there) and a `serious` floors at
  Not-yet. There is **no** separate "Unknown" verdict input; the prior draft's "costs a little but
  never hard-caps" semantics were not expressible and are replaced by this explicit mapping. Two runs
  yield the same verdict.
- **A3 (hardcoded DSN) is `minor` at every tier and self-contained** — a Sentry DSN is public by
  design (it ships in client bundles), exactly the reasoning the secrets module applies to Stripe
  `pk_` / Supabase anon keys. No `secrets` escalation (that corpus has no DSN rule).
- **Swallowed errors (the old A4) are gone** — owned by `error-handling` §E to avoid duplicate
  findings.
- Every † row is capped at `serious` regardless of tier (honesty rule).

---

## 4. Calibrated examples

**Example 1 — SDK installed, never initialized (dead dependency).**
`package.json` lists `"@sentry/node": "^8.x"`; no `Sentry.init(` found after checking aliases and
wrapper functions.
```ts
// nowhere in the codebase: Sentry.init({ dsn: process.env.SENTRY_DSN })
```
→ **serious † at Scale** (minor advisory at Launch-ready, N-A at Hobby) — A2. The dependency is
dead weight; errors are not captured despite the package being installed. `needs-check`, because a
whole-repo negative can't be fully proven (init may be aliased / wrapped / in a bootstrap file).
We require **import AND init**, not a deps entry — but we don't assert absence from one grep miss.

**Example 2 — initialized but no errors will be reported (the dead-but-initialized trap).**
```ts
// instrument.ts
Sentry.init({ dsn: process.env.SENTRY_DSN })   // init present
// app.ts — Express app, but Sentry.setupExpressErrorHandler(app) is never called
```
→ **serious at Scale** (minor at Launch-ready) — A5. The pass-bar's import-AND-init triad is
satisfied, yet uncaught route errors never reach Sentry because the framework error handler is not
wired. This is the natural extension of import-AND-init and is statically provable for a known
framework. Fix: `Sentry.setupExpressErrorHandler(app)` after the routes (or `instrumentation.ts` +
`onRequestError` for Next.js).

**Example 3 — hardcoded DSN is hygiene, not a secret.**
```ts
Sentry.init({ dsn: "https://abc123@o45.ingest.sentry.io/678" })   // tracked file
```
→ **minor at every tier** — A3. A Sentry DSN is public by design (it is embedded in the browser
SDK and shipped to every visitor); the worst case is event spoofing / quota abuse, not data access.
Move it to `process.env.SENTRY_DSN` for config cleanliness. **Not** escalated to `secrets` and
**not** "rotate now" — same reasoning the secrets module uses for Stripe `pk_` and Supabase anon
keys. A real Bugsnag/Rollbar **server token** baked in source IS a secret → that is the `secrets`
module's finding, not this one.

**Example 4 — liveness vs readiness (don't conflate them).**
```js
app.get('/livez', (req, res) => res.sendStatus(200))            // liveness — correct, shallow
app.get('/readyz', async (req, res) => {                        // readiness — deps, with timeout
  try { await db.query('SELECT 1'); await redis.ping() }
  catch { return res.status(503).json({ status: 'down' }) }
  res.json({ status: 'ok', db: 'up', cache: 'up' })
})
```
→ **pass** (C2 liveness + C3 readiness). A shallow `/livez` is the **right** liveness check — forcing
a DB call in liveness causes restart cascades when the DB blips. The `/readyz` pings the service's
critical deps (DB + cache), has a failure path (503), and returns a status object. If the service
also used a queue and `/readyz` checked only the DB → **C4 needs-check** ("readiness misses the
queue"). If the service has **no** dependencies, a shallow 200 alone is the pass (per-sub-check N/A).

**Example 5 (honesty anchor) — the dashboard you cannot see.**
Repo shows `Sentry.init({ dsn: process.env.SENTRY_DSN })`, the Express handler wired, env-configured.
Whether `SENTRY_DSN` is set in prod, whether alert rules exist, and whether traces actually arrive
are **not in the repo**.
→ emit a **needs-check / Unknown** item, not a Pass:
`verify this yourself: provider → Settings → Alerts has ≥1 rule; SENTRY_DSN is set in your deploy
env; an uptime monitor pings the health route.` The code-side state is "code-side configured", never
"telemetry confirmed working".

---

## 5. Evidence + fix

Evidence uses the pinned schema verbatim: `"<path>:<line> — <one-line description>"`, plus
`confidence: confirmed | needs-check`. `needs-check` items carry status **Unknown** and a
`verify this yourself: <where>` pointer instead of a `file:line` claim of fact.

**Absence-finding citation (per Codex).** An absence (no SDK, no logger, no health route) has no
offending line. Cite the **service manifest + the searched roots**, e.g.
`services/api/package.json — no error-tracking provider in deps (searched services/api/src/, excl. tests/examples)`,
with no line number (or `:0`). Emit **one absence finding per deployable service** so re-runs are
deterministic. Never fabricate a `file:line` for something that isn't there.

**Evidence examples (provable):**
- `services/api/package.json:0 — @sentry/node in deps but no Sentry.init() found (checked aliases/wrappers); searched services/api/src` · needs-check (A2)
- `src/instrument.ts:8 — Sentry DSN hardcoded as a string literal; public by design — move to env for config cleanliness` · confirmed (A3)
- `src/app.ts:0 — Sentry init present but setupExpressErrorHandler not wired; uncaught route errors won't be reported` · confirmed (A5)
- `services/worker/src:0 — no operational logging (no logger import, no log calls) in a server service` · confirmed (B0)
- `src/server.ts:41 — server uses raw console.log; no leveled logger (pino/winston/stdlib logging) imported` · needs-check (B1)
- `src/routes/health.ts:3 — /healthz returns static 200; valid liveness, but service has a DB and no readiness route` · confirmed (C2)

**Evidence examples (needs-check / Unknown):**
- `verify this yourself: Sentry → Settings → Alerts — at least one alert rule exists` · needs-check (A7)
- `verify this yourself: deploy env (Vercel/Fly/Railway) — SENTRY_DSN is actually set in prod` · needs-check (A7)
- `verify this yourself: an uptime monitor (UptimeRobot / Better Stack) pings your health endpoint` · needs-check (E1)

**Fixes — at the user's communication level (Q5):**

| Finding | Non-technical | Senior |
| --- | --- | --- |
| A1 no error tracking | "Right now, if your app crashes for a user, you'll never find out. Add Sentry — it emails you when something breaks." | "Add a server-capable error tracker (`@sentry/node` / `sentry-sdk`), `Sentry.init({ dsn: process.env.SENTRY_DSN })` at boot, and wire the framework error handler." |
| A2 dead dep | "Sentry is installed but switched off — turn it on so it actually catches errors." | "Wire `Sentry.init()` at process start; dep is present, init not found (verify it isn't aliased/wrapped)." |
| A3 hardcoded DSN | "Your Sentry address is written in the code. It's not a password (it's safe to be public), but it's tidier to move it into a setting." | "Move the DSN to `process.env.SENTRY_DSN` for config cleanliness. It's a public client identifier — no rotation/breach (unlike a real provider token, which → secrets)." |
| A5 handler not wired | "Sentry is on but not connected to your web server, so crashes still slip by — connect it so it catches them." | "Mount `Sentry.setupExpressErrorHandler(app)` after routes (Express) or add `instrumentation.ts` + `onRequestError` (Next.js); init alone doesn't capture uncaught errors." |
| B0 no logging | "Your server keeps no record of what happens, so when something breaks you have nothing to look at — add a logger." | "Add a leveled logger (`pino`/`winston` or stdlib `logging`) and log at request/error boundaries." |
| B1 console.log only | "Your server uses basic print statements — a proper logger lets you search and filter what happened." | "Replace raw `console.log` in server files with `pino`/`winston` (or stdlib `logging`/`structlog`). `console.error`/`warn` already count as leveled." |
| C1/C2/C3 health | "Add a simple 'is it alive' page, and a 'is it ready' page that checks your database — so your host knows when you're really down." | "Keep liveness shallow (200); add a readiness route that pings critical deps (DB/cache/queue) with timeouts and a 503 failure path. Don't put DB access in liveness." |
| A7/D3/E1 Unknown | "I can't see your Sentry dashboard from the code — log in and confirm alerts are on, the key is set in production, and something is watching your uptime." | "Verify DSN set in prod env + ≥1 alert rule + an uptime monitor on the health route (out-of-repo)." |

---

## Review fold

Two independent reviews were run on the prior draft (CLAUDE: revise; CODEX: reject). Both
converged on the same core defect — the module gated at Launch-ready and double-counted with
sibling verticals. Resolution per item:

### Accepted — folded in

- **Launch-ready gating contradicts tiers.md** (CLAUDE serious #1; CODEX serious "advisory but
  findings alter verdict"). The biggest behavioral defect. **Fixed (option a):** observability gates
  only at **Scale**; every Launch-ready cell is `minor` (advisory, non-gating) + a banner; Hobby is
  whole-vertical N-A. tiers.md is the shared contract read by all 8 verticals, so we conformed to it
  rather than changing it.
- **A4 swallowed-errors duplicates error-handling §E** (CLAUDE serious #2; CODEX serious on empty-
  catch detection). **Fixed:** A4 removed entirely. `error-handling` §E owns swallowed/broad catches
  (richer detector + consolidation). Ownership boundary stated explicitly in §2 so the executor never
  emits both. The related CODEX points (empty-catch misses `.catch(()=>{})` / suppress helpers /
  log-only; deliberate best-effort cleanup) are therefore that module's concern, not re-litigated here.
- **B1 "server dirs only" undefined + false fails** (CLAUDE serious #3; CODEX serious "server dirs
  undefined" + "raw log calls biased/needs-check"). **Fixed:** added stdlib `logging` (Python) and
  `pino`/`winston`/`bunyan`/`log4js` + `console.error`/`console.warn` awareness to B2; replaced
  "server dirs only" with a concrete testable rule (imports a server framework/DB/queue client AND
  not under test/scripts/migrations/config/excluded roots); dropped the "cleanly deterministic
  Semgrep" claim; B1 is `needs-check` unless server-attribution is confirmed; `console.*`-no-logger
  capped at hygiene `minor`. Confirmed occurrences reported with production/test exemptions.
- **A3 hardcoded DSN over-rated + dangling secrets escalation** (CLAUDE serious #4; CODEX serious
  "DSNs are public client identifiers"). **Fixed:** A3 downgraded to `minor` at all tiers, framed as
  hygiene not breach, **not** escalated to secrets (that corpus has no DSN rule). Consistent with the
  secrets module's treatment of Stripe `pk_` / Supabase anon keys. A real provider **credential**
  (Bugsnag/Rollbar token, APM key) is cross-referenced to `secrets`, not re-emitted.
- **PASS bar stops at init; misses dead-but-initialized** (CLAUDE serious #5; CODEX serious "init
  alone does not prove uncaught errors reach the provider"). **Fixed:** added A5 — verify the
  framework error handler / instrumentation is wired (Express `setupExpressErrorHandler`, Next.js
  `instrumentation.ts` + `onRequestError`); absent → finding. Added A4 (disabled/inert init:
  `enabled:false`, empty DSN, `tracesSampleRate:0`, dev-only guard) per CODEX "any init passes even
  with enabled:false…".
- **§3 table lacks a Confidence column** (CLAUDE minor #6; CODEX minor "absence findings lack
  searched scope"). **Fixed:** added a Confidence column (confirmed | needs-check) + † markers; every
  row's confidence is now explicit in the table, not buried in prose.
- **C1 fixed path allowlist + one-regex search + C3 ORM idioms** (CLAUDE minor #7; CODEX serious
  ×4 on health: route-name regexes miss prefixed/composed/custom/gRPC/platform probes; liveness vs
  readiness conflated; only-handler-body search; one-dep coverage; no timeout/failure path).
  **Fixed:** broadened the path set + fuzzy fallback; per-framework route reconstruction + deployment
  probe config; separated **liveness (shallow, correct)** from **readiness (deps)** with a
  restart-cascade warning; follow helper calls (C3); derive critical deps and flag partial coverage
  (C4); require timeout + failure path (C5); C1 `needs-check` unless a framework idiom is matched.
- **A5/A6 full-stack filename pairing brittle (SDK v8 `instrumentation.ts`)** (CLAUDE minor #8;
  CODEX serious "filename pairing misclassifies modern Next.js/SvelteKit"). **Fixed:** A6 detects
  server init by import+init in `instrumentation.ts` / `hooks.server.ts` in addition to the legacy
  `sentry.server.config.*`; `needs-check` when only the legacy-filename heuristic is available; SDK
  v8 migration noted so the executor doesn't false-positive.
- **A2 proving absence is a false-positive trap** (CLAUDE minor #9; CODEX serious "init regexes
  miss aliases/wrappers/bootstrap"). **Fixed:** A2 is `needs-check`; init detection checks aliases,
  wrapper functions, bootstrap files, preload flags, env auto-instrumentation; a single grep miss is
  not proof of absence.
- **SKILL.md / cross-vertical escalation not specified** (CLAUDE minor #10). **Fixed:** removed the
  dependency on unspecified escalation behavior. A3 is self-contained `minor`; ownership boundaries
  (swallowed→error-handling, sensitive-logging→error-handling/input-data-safety, real credential→
  secrets) are stated as "do not emit here" rather than a hand-off mechanism that doesn't exist yet.
- **"Unknown costs a little but never hard-caps" not expressible** (CLAUDE minor #11; CODEX serious
  "Unknowns both never-hard-cap and prevent Ready"). **Fixed:** Unknown/needs-check findings are
  emitted as ordinary `minor` (or `serious` at Scale) and handled by the existing verdict function
  (a minor → at most Almost-there, never a clean Ready; serious → Not-yet). No separate Unknown
  verdict input. Determinism preserved.
- **Extra "Scope & framing" section violates the 5-section parser contract** (CODEX serious).
  **Fixed:** the module file (`references/observability.md`) has exactly the five contract sections;
  framing lives in this design doc's preamble only, not in the parsed module.
- **Cells like "minor (advisory)" / "Unknown checklist" violate the enum** (CODEX serious).
  **Fixed:** table cells are only `fatal | serious | minor | N-A`; "advisory" is conveyed by the
  column being all-minor at Launch-ready + a banner, not by a non-enum cell value.
- **One instrumented service makes a monorepo pass** (CODEX serious). **Fixed:** per-deployable
  evaluation; findings and N/A notes emitted per service.
- **Tests/examples/generated/vendored/docs not excluded** (CODEX serious). **Fixed:** explicit
  included-roots + exclusion list (same skip-list as secrets/error-handling); hits there are
  `needs-check` or dropped, never `confirmed`.
- **Lockfile-only transitive SDK suppresses "no SDK"** (CODEX serious). **Fixed:** A1 requires a
  **direct** dependency + application import/config, not a lockfile entry.
- **Fixed provider allowlist misses providers; @sentry/* browser-only counts as backend** (CODEX
  serious ×2). **Fixed:** extensible provider signatures + an unknown-provider path; require a
  **server-capable** package + server-side usage (browser-only `@sentry/browser`/`@sentry/react`/
  LogRocket don't satisfy backend tracking).
- **DSN-from-env is Sentry-specific** (CODEX serious). **Fixed:** A3/A1 use provider-specific
  credential rules; non-Sentry providers use their own credential/config shape and accepted
  env/secret-manager indirection.
- **"Full pass" overclaims working telemetry** (CODEX serious; CLAUDE Example 4). **Fixed:** the
  code-side pass is labeled "code-side configured"; runtime delivery / env / alerts are `needs-check`
  Unknown (Example 5).
- **No "no operational logging at all" rule** (CODEX serious). **Fixed:** added B0 (server with no
  logger AND no raw log calls).
- **Leveled ≠ structured** (CODEX serious). **Fixed:** added B3 (`needs-check`) verifying a JSON /
  structured formatter is configured.
- **D1 absence ≠ no tracing (agents/sidecars external); init list misses preload/auto-instr**
  (CODEX serious ×2). **Fixed:** D1 reports "no repo-managed tracing" with runtime `needs-check`;
  D2 init signatures include preload flags / env auto-instrumentation / wrappers / version variants.
- **Statically found route may be unreachable** (CODEX serious). **Fixed:** code presence
  `confirmed`, operational reachability `needs-check` (C1 note).
- **Serverless forced to expose health routes** (CODEX serious). **Fixed:** platform-owned-health
  per-target N/A in §1.
- **Uptime monitoring had no numbered rule** (CODEX minor). **Fixed:** added §2.E (E1), `needs-check`,
  advisory, with exact output and tier behavior.
- **A4/A5/B3/D1/D2 lacked one-line fixes** (CODEX minor). **Fixed:** §5 fix table covers every
  emitted finding type at both comm levels.

### Rejected — with reason

- **CODEX serious: "Hobby is declared whole-vertical N/A while its table emits minors."** Resolved
  by **making them consistent** rather than keeping minors at Hobby: the Hobby column is now **N-A on
  every row** (the whole vertical is skipped at Hobby per tiers.md), so there is no inconsistency.
  Not a rejection so much as the chosen direction of the fix.
- **CODEX serious: "Empty handlers can be deliberate best-effort cleanup — add allowlists/
  annotations."** Not adopted **in this module** — swallowed-catch detection is owned by
  `error-handling` §E, which already handles control-flow recovery, boundary-converting, and the
  consolidation rule. Folding allowlist logic here would re-create the duplicate detector the reviews
  asked us to remove. Deferred to the owning module.
- **CODEX serious: "Sensitive-field logging / telemetry-scrubbing checks."** Valuable but owned by
  `error-handling` (error-path logging of secrets) + `input-data-safety` (PII). Observability
  cross-references the risk; adding an independent detector here would double-count. Cross-vertical
  context only, by design.
