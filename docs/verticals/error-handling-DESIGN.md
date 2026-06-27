# Error handling & reliability — vertical design

Key: `error-handling`
Module file: `.claude/skills/production-scan/references/error-handling.md`
Research verdict: **adapt** / coverage **partial**.

This doc specifies how the `error-handling` module fills the 5-section `_TEMPLATE.md`
contract. Vertical scope: unhandled async/promise rejections, no error boundary, crashes on
edge cases, leaking stack traces / debug surfaces to users, and error-path handling that
swallows failures or logs sensitive data.

**Language coverage (declared, per review).** Mechanical rules target **JS/TS and Python**
only. The vertical still *applies* to other languages, but for them it emits a single
coverage-limitation note (`Error-handling deep checks: limited — only JS/TS and Python have
mechanical detectors; <lang> checked for the universal swallowed/over-broad-catch smell only`)
rather than claiming detection it can't perform. The universal catch smells (empty / bare /
swallowed) are attempted for any C-family / try-except language as best-effort `needs-check`.

## How prior-art rules are reused (adapt)

We do **not** shell out to eslint/pylint/bandit (a vibe repo usually can't run them — no
tsconfig, no venv, no plugins). We reuse their **rule catalogs as an LLM checklist** and read
the repo statically. Each detector below names the rule it adapts:

| Borrowed rule | Source | Our use |
| --- | --- | --- |
| `no-floating-promises`, `no-misused-promises` | typescript-eslint | unawaited / boolean-position promise detector |
| `no-unsafe-optional-chaining` | ESLint core | optional-chaining edge-case-crash detector |
| error-boundaries rule | eslint-react / react-hooks | root Error Boundary holistic check + verbatim fix rationale |
| `no-empty`, S1166 (caught-not-logged-not-rethrown) | ESLint / SonarQube | swallowed-exception detector |
| W0702/broad-except, E722, B110/B112 | Pylint / Flake8 / Bandit | over-broad + swallowed catch (Python) |
| B201 (`flask_debug_true`), Django `DEBUG`, B113 | Bandit | debug-leak + missing-timeout detectors |
| asyncio coroutine-never-awaited (RuntimeWarning) | CPython / ruff `RUF006` | un-awaited coroutine / discarded `create_task` (Python) |

Our value-add over all of them: **map every finding to user-facing blast radius** (the per-tier
table + the blast-radius modifiers below) and emit **so-what + copy-paste fix** in plain
language, not a rule ID.

---

## Section 1 — Applies when

`error-handling` applies **broadly** — almost any project that runs code has crash surfaces.
The gate selects *which* detectors fire, not whether the vertical runs.

- **Always applies** if any executable code is present (JS/TS, Python). The swallowed /
  over-broad catch and unhandled-async detectors are language-driven.
- **Server detectors** (centralized error handling, debug-leak, missing timeouts,
  stack-trace-to-client) fire when a **network-facing entrypoint** is present. Detect by
  executable entrypoint, NOT only by a framework import (per Codex — stdlib servers,
  serverless handlers, and local wrappers have no framework import):
  - a backend framework imported AND used: `express`, `fastify`, `koa`, `nest`, `next`
    (route/api handlers), `flask`, `django`, `fastapi`, `aiohttp`, `starlette`;
  - OR a stdlib server: `http.createServer`, Python `http.server` / `BaseHTTPRequestHandler`,
    `socketserver`;
  - OR a serverless handler signature: `exports.handler = async (event, context)`,
    `export async function handler(req)`, Vercel/Next `export async function GET/POST(req)`,
    a `def handler(event, context):` / `def lambda_handler(...)`.
- **React detectors** (root Error Boundary, render-phase try/catch misuse) fire when `react` /
  `next` / `react-dom` is imported AND used.

**Mechanical "imported AND used" proxy (per review — no dead-code analysis).** "Used" =
the import identifier appears **at least once outside the import statement** — a JSX tag, a
hook call, an `app.get` / `@app.route` / `@app.errorhandler` decorator, a `new
SomeFramework()`. We do **not** claim dead-code elimination. An import that is truly dead but
referenced once is a rare, acceptable false positive that lands as `needs-check`, consistent
with the design's "bias toward auditing".

Signal counts only if **imported AND used** (per DESIGN detection precedence). Import present
but usage unclear → vertical still applies, finding marked `needs-check`.

**Reachability / exclusion gate before `confirmed` (per both reviews).** A regex or
file-presence hit is only `confirmed` if it is in **reachable application source**. Apply the
same skip-list the secrets module uses, and never mark a finding `confirmed` from:
- test / fixture / mock dirs: `__tests__/`, `*.test.*`, `*.spec.*`, `tests/`, `fixtures/`,
  `mocks/`, `e2e/`;
- example / sample files: `*.example.*`, `examples/`, `*.sample`;
- vendored / build output: `vendor/`, `dist/`, `build/`, `.next/`, `out/`, `*.min.js`,
  lockfiles;
- demonstrably dead code (file never imported by any entrypoint, when cheaply checkable).
A hit in those locations is downgraded to `needs-check` ("found in non-production path —
confirm it ships") or dropped, never `confirmed`.

**N/A wording** (only when the repo has no runnable application code at all — e.g. a docs-only
or pure-config repo):
`N/A — No executable application code detected; error handling not applicable.`

Sub-detectors that don't apply emit a scoped note rather than a finding, e.g.
`React Error Boundary check: N/A — no React UI detected.` ·
`Server error-handling checks: N/A — no network-facing entrypoint detected.`

---

## Section 2 — What to look for

Each pattern tagged `provable` (confirmable from a static read; eligible for `fatal`) or
`needs-check` (runtime/dashboard/wiring/type-resolution-dependent; capped at `serious`, never a
silent hard-cap). **Where a claim needs type or symbol resolution we cannot do statically, the
finding is `needs-check`, not a silent flag** (per both reviews).

### A. Stack-trace / debug leakage to users — the user-facing severity spike

- **Flask debug mode** — `provable` when a literal-true is baked into tracked, non-dev config;
  `needs-check` when env-/config-driven.
  - PROVABLE (literal, no env guard): `app\.run\([^)]*debug\s*=\s*True`, `app\.debug\s*=\s*True`,
    `app\.config\[['"]DEBUG['"]\]\s*=\s*True`. Werkzeug debugger = RCE + traces in the browser.
    (Bandit B201.)
  - PROVABLE-dangerous-default (per CLAUDE): an env read whose **literal default is truthy** —
    `os.getenv('FLASK_DEBUG', 'True')`, `config('DEBUG', default=True)`, `... or True`. If the
    var is unset in prod (the typical vibe mistake) debug is on. Classified the **same as a
    hardcoded True** — provable-dangerous-default.
  - `needs-check` (per Codex): aliases / `FLASK_ENV` / `FLASK_DEBUG=1` in env, Compose /
    Kubernetes manifests, CLI `--debug` flags, or an env read with a **safe/False default or no
    default**. Report "debug may be on in prod — confirm the active config".
- **Django `DEBUG`** — `provable` for `^\s*DEBUG\s*=\s*True` in the **active** settings module,
  plus the truthy-default env-read form above (`DEBUG = os.environ.get('DEBUG','True')=='True'`).
  - Exclude dev/test settings files (per Codex): `settings_dev.py`, `settings/local.py`,
    `*_test.py`, files only imported under a `DEBUG`-implying name. A `DEBUG=True` in
    `settings_dev.py` is `needs-check` ("dev settings — confirm prod uses a different module"),
    not `confirmed`. Imported / inherited / computed `DEBUG` (e.g. `DEBUG = env.bool(...)`,
    `from .base import *` overrides) → `needs-check`: resolve the active settings module if
    cheaply possible, else report which module to check.
- **Werkzeug debugger as RCE — fatal-eligibility (Codex tension, reconciled).** Codex argues
  exposure is runtime-dependent so cap at serious. We **keep fatal-eligible only for the
  PROVABLE literal/truthy-default form with no env guard in tracked production config** — that
  is the canonical thing a vibe-coder ships by accident and it is provable-as-written
  (consistent with Bandit B201 and the design's "provable-in-source may be fatal" honesty
  rule). The env-/dev-file forms above are `needs-check` and capped at serious, which is exactly
  Codex's "otherwise cap at serious". Documented, not silently rejected.
- **Response sink returns exception internals to the client** — split into two detectors (per
  both reviews; the old single regex was leaky + blind).
  - **(A1) Exception-binding taint to a response sink — `provable`.** Key off the **caught
    exception identifier**: `catch (X) { ... }` (JS) / `except ... as X:` (Python). Flag when a
    response sink receives `X.stack` / `X.message` / `X` itself, or `str(X)` / `repr(X)` /
    `traceback.format_exc()`, **inside an HTTP response body**. Response sinks (framework-aware,
    per both reviews): `res.send|json|end`, Fastify `reply.send|reply.code(..).send`, Koa
    `ctx.body =`, NestJS exception-filter `response.json|.send`, Next/Web `Response.json` /
    `new Response(...)`, `return Response(...)` (FastAPI/Starlette), Flask `return <body>, 500`,
    GraphQL `formatError` returning the raw error. Span fluent / multiline chains
    (`res\n.status(500)\n.json({error: X.stack})`) and template literals
    (`` res.send(`${X.stack}`) ``) by working from the AST/caught-binding, not a single line.
  - **(A2) Bare `.message` / `str(e)` with no exception-binding provenance — `needs-check`.**
    Per both reviews `res.send({ data: user.message })` is a legitimate `message` field, and
    `.message` / `str(e)` are not inherently sensitive. Only flag a `.message` / `str(e)` sink
    when the variable is the caught-exception binding (→ A1). A `message` field on a
    non-exception object is **not** a finding.
  - **Serialization caveat (Codex) — `needs-check`.** `res.json({ error: err })` may serialize
    a native `Error` to `{}` (false positive) — classify `needs-check` unless a custom
    serializer / `toJSON` exposing `.stack` is visible. `json({err})` object-shorthand is
    treated as `json({err: err})`.
  - **Content-based, not name-based severity (Codex).** Severity is set by **what is exposed**:
    a stack trace / internal file paths / SQL / secret values = high; a generic developer
    message with no internals = lower. Reflected in the per-tier table (Scale-fatal gated on
    sensitive content, not on the property name).
- **Source maps shipped to prod** — `needs-check`, **config-flag only** (per both reviews).
  The file-presence `.map`-under-`dist/` check is **dropped**: those dirs are gitignored or
  local-build artifacts and say nothing about what's deployed. Keep only the **tracked config
  intent**: `productionBrowserSourceMaps: true` (Next), `sourcemap: true` / `devtool: 'source-map'`
  in vite/webpack/rollup config. Reported as "config emits public source maps — confirm
  publication & whether sensitive source is exposed"; minor unless it provably exposes sensitive
  source.

### B. Unhandled async / promise rejections (JS/TS)

- **Floating promise — split by call-site resolution (per both reviews).**
  - `provable` ONLY when the un-awaited bare-expression-statement call is to: (a) a function
    **declared `async` in the same repo** (resolvable from the AST), OR (b) the known
    Promise-returning **allowlist** (`fetch`, `axios(...)`/`axios.get|post`, `.then()` chains,
    `prisma.*`, `supabase.*`, `.save()`/`.create()`/`.update()` on an ORM model, `fs.promises.*`,
    `*.query(...)` on a DB client) — and it is not `await`ed, not `.then(...).catch(...)`-chained,
    not assigned/returned.
  - `needs-check` when the callee is an **unknown function** (most bare calls in vibe code are
    synchronous — `console.log()`, `setState()`, `arr.push()`). An unresolved call is **not** a
    silent flag; report "verify this returns a Promise".
  - **`void somePromise()`** — `provable` floating when the inner call is allowlist/async-decl;
    `needs-check` when the callee is unknown or demonstrably handles its own rejection
    internally (per Codex `void` is not always unhandled). Never treat `void` as a *fix*.
  - **Additional consumed-but-unhandled shapes (per Codex):** a `.then(onFulfilled)` with **no
    `.catch` / no second arg** (rejection unhandled); an `async` function passed directly to
    `Array.prototype.forEach` (errors are swallowed). Both `provable`. A promise **stored in a
    var but never awaited/consumed** → `needs-check` (can't prove non-consumption statically).
- **Promise in a boolean/conditional position** — `provable` only when the callee resolves to
  async/allowlist; `needs-check` otherwise (per Codex — `if (somePromise())` is not provable
  from naming/syntax). Pattern: `if (asyncFn())`, `asyncFn() ? ... : ...`, `!asyncFn()` — the
  promise is truthy always; logic is wrong. (typescript-eslint `no-misused-promises`.)
- **Unsafe optional chaining — separate crash from wrong-value (per Codex).**
  - **CRASH (`provable`):** member access on the **short-circuited result, outside the protected
    chain** — `(a?.b).c`, `(a?.b)[0]`, destructuring `const {x} = a?.b`. These throw TypeError
    when `a?.b` is `undefined`. (ESLint `no-unsafe-optional-chaining`.)
  - **NOT a crash (corrected per Codex):** `a?.b()` and `a?.b[0]` do **not** throw merely
    because `a` short-circuits (the call/index is part of the optional chain). Do not flag them
    as crashes.
  - **WRONG-VALUE (`provable`, separate finding):** arithmetic on an optional —
    `a?.b + 1` produces `NaN`, not a throw. Classified as a correctness/wrong-value smell
    (minor), not a crash path.

### B-py. Unhandled async (Python — added per Codex)

- **Un-awaited coroutine** — `provable`. A call to a same-file/imported `async def` on its own
  statement line, not `await`ed, not wrapped in `asyncio.create_task`/`gather`/`ensure_future`
  (raises RuntimeWarning "coroutine was never awaited"; the body never runs).
- **Discarded `create_task`** — `needs-check`. `asyncio.create_task(coro())` whose result is
  not stored anywhere (a fire-and-forget task can be GC'd and its exception lost). `needs-check`
  because a module-level set holding the task may exist elsewhere (ruff `RUF006`).
- **Task exception never retrieved** — `needs-check`. `gather(...)` without
  `return_exceptions` handling, or a task whose `.result()`/`.exception()` is never read.

### C. Centralized server error handling + observability (reframed per both reviews)

The old "no global handler = high finding" is wrong on two counts (Codex): (1) frameworks
already convert uncaught request exceptions to 500s, and (2) a `process.on('uncaughtException')`
that **continues** is itself dangerous (corrupted state). So we do **not** flag mere absence of
a global handler. Instead:

- **Unsafe exposure on the error path** — covered by detector A1/A2 above (the real risk is
  leaking internals, not missing a net).
- **No error observability at Scale** — `needs-check`. On a network-facing app at Scale tier,
  is there ANY error sink (error-tracking SDK `Sentry`/`@sentry/*`, a structured `logger.error`
  in a central handler, or framework error hook)? Absence means "you won't know when it breaks"
  (a Scale-tier reliability gap, cross-referenced with the observability module — do not
  duplicate its verdict). `needs-check`, capped at serious.
- **Swallow-and-continue global handler — `provable` anti-pattern.** A
  `process.on('uncaughtException', () => {})` or `('unhandledRejection', …)` whose handler logs
  and then **does not** exit / let a supervisor restart (no `process.exit`, no rethrow) — flag
  it: continuing after an uncaught exception can corrupt state (per Codex). The correct shape is
  log → graceful termination → supervisor restart. Reframed away from "presence good / absence
  bad".

### D. React error boundary (holistic — lowered confidence per both reviews)

- **No Error Boundary protecting the rendered root** — `needs-check`. Finding *a* boundary file
  does **not** prove it wraps the root or the affected route (Codex), so confidence is capped.
  Holistic search: does the app have ANY `componentDidCatch` / `getDerivedStateFromError`
  class, a library boundary (`react-error-boundary`), or a framework equivalent? Zero boundaries
  anywhere on a React app = one render-phase throw whites out the screen → report it. If a
  boundary exists but ancestry to the root can't be resolved, report "boundary found but
  couldn't confirm it wraps the root — verify".
  - **Next App Router specifics (per Codex):** an `error.tsx` is **segment-scoped**, not a root
    boundary; root-layout failures need `global-error.tsx`. Check for `app/global-error.tsx` for
    root protection and note per-segment `error.tsx` only protects its own segment.
- **try/catch used where only a boundary works** — `provable`, but **narrowed** (per Codex —
  "try/catch wrapping JSX" was too broad and flagged valid sync local computation). Restrict to:
  (a) a `try/catch` wrapping a `use(promise)` hook call (rejected `use` promises are caught only
  by a boundary, never try/catch), or (b) a `try/catch` whose body is **only** a child-component
  render expression relied on to catch that child's render-phase throw. A try/catch around
  synchronous local computation is **not** flagged. Borrow eslint-react's rationale verbatim in
  the fix.

### E. Swallowed exceptions — the single most universal reliability smell (first-class)

- **Empty catch** — `provable`. JS: `catch (e) {}` / `catch {}` (ESLint `no-empty`). Python:
  `except ...: pass` (Bandit B110) and `except ...: continue` (Bandit B112).
- **Caught but neither logged, rethrown, nor recovered** — `provable`, **refined per Codex**
  (the old "not logged or rethrown" flagged legitimate fallback / sentinel-return / expected-
  error handling). Flag ONLY when the catch body, by control flow, does **all** of: no real
  logging **call** (an actual `logger.error(...)` / `console.error(...)` invocation, not a
  substring token — per Codex), AND no `throw`/`raise`/re-return of the error, AND **no
  meaningful recovery** (no fallback value returned, no retry, no sentinel/default assigned, no
  expected-error branch). A catch that returns a fallback or sets a default is **handled**, not
  swallowed. Borderline cases (recovery present but unclear) → `needs-check`. (SonarQube S1166.)

### F. Over-broad catch

- **Bare `except:`** — `provable`. Regex `except\s*:` (flake8 E722 / pylint W0702 — also eats
  `KeyboardInterrupt`/`SystemExit`).
- **`except Exception:`** — `provable` only when swallowed/over-broadening; **valid at
  boundaries (per Codex):** an `except Exception` at a **process / request / job boundary** that
  **logs and converts to a controlled failure** (returns a 500, marks the job failed, etc.) is
  correct → not flagged (or `needs-check` if the boundary context is unclear). Classify by
  boundary context + handler behavior, not syntax alone.
- **JS catch-all that swallows** — overlaps with E; here the smell is catching *everything* and
  continuing. The JS fix is **not** "catch the specific type" (not expressible in JS catch
  syntax — Codex); it is **in-body discrimination** (`if (!(e instanceof FooError)) throw e`) or
  rethrow.
- **Finding consolidation (per Codex).** One bare/empty catch can match empty-catch AND
  broad-catch AND swallowed simultaneously. **Emit ONE finding per catch block**, at the
  **highest applicable severity**, naming the combined smell — never three findings for one
  defect.

### G. Missing timeouts / resource guards

- **Network/HTTP call with no timeout** — `provable` only for clients with a **known timeout
  param and no wrapper/config in scope**; `needs-check` when a wrapper / configured instance /
  `AbortSignal` / `Promise.race` / later `setTimeout` could supply one (per both reviews —
  absence of a `timeout=` arg does not prove no timeout).
  - PROVABLE: Python `requests.get/post/...(...)` with no `timeout=` (Bandit B113).
  - Client catalog (per Codex, maintained list): Python `requests`, `httpx`, `aiohttp`,
    `urllib`; JS `fetch`, `axios`, `got`, `undici`, node `http.request`. For each, the provable
    form is "call with no timeout param AND not on a pre-configured client instance".
  - **`fetch` correction (per CLAUDE):** `fetch` has **no `timeout` option** — it needs
    `AbortController` / `AbortSignal.timeout()`. A `fetch` with no signal is `needs-check` (a
    wrapper or default signal may be wired elsewhere), and the Section-5 fix text must NOT
    imply `fetch` takes a `timeout` option.
  - **Configured-instance escape:** `axios.create({ timeout })`, an `httpx.Client(timeout=…)`,
    or a wrapper module sets the timeout once → calls through it are not findings; mark
    `needs-check` if the wrapper can't be resolved.
- **Unbounded retry** — `needs-check`. Concrete shape: a `while True:` / `for(;;)` /
  `while (true)` loop whose body retries an I/O call and has **no** termination counter,
  deadline check, `break` on success only after N tries, cancellation, or backoff. Reported as
  "retry loop with no cap — confirm a max-attempts / deadline guard".
- **Resource opened without release** — `needs-check`, per-language acquire/release pairs (per
  Codex — generic "no finally" ignores context managers / RAII / framework cleanup): Python
  `open(...)` not in a `with` and not `.close()`d in a `finally`; a DB connection/cursor / lock
  acquired with no `with` / `try/finally`; JS a file handle / stream / DB client opened with no
  `finally` close. Reported as "opened without a guaranteed cleanup path — confirm".

### Blast-radius modifiers (per both reviews — severity is not fixed by type alone)

The per-tier table gives the **base** severity. The model then applies these modifiers (the
design's "map every finding to blast radius" promise made mechanical):

- **Critical-path bump:** a swallowed exception, missing timeout, or stack-leak on a
  **payment / auth / data-write** path (`/login`, `/checkout`, `stripe.*`, `charge*`, a DB
  write/`UPDATE`/`DELETE`) → **bump one level** (e.g. swallowed-on-payment = serious at
  Launch-ready, not minor). A swallowed payment/auth/write failure violates the tier's
  real-data + obvious-failure bar.
- **Exposure bump:** a leak / timeout on a **public, unauthenticated request handler** is worse
  than one in an internal script.
- **Content gate (down):** raw exception text that exposes **no** sensitive content (no stack,
  no internal paths, no secrets) does not reach `fatal` at Scale — it stays serious.
- **Frequency / recovery:** a finding on a hot path (route handler / render / top-level module
  init) that can reject and crash the process is worse than fire-and-forget in a non-critical
  background path.

---

## Section 3 — Per-tier severity table

Rows = real finding types. Cells = `fatal | serious | minor | N-A`. Base severity; the
blast-radius modifiers above adjust within a column. `needs-check` findings are **capped at
serious** per the honesty rule (never `fatal`), shown with a † marker.

| Finding | Hobby / Demo | Launch-ready | Scale / Commercial |
| --- | --- | --- | --- |
| Flask/Django debug literal-True or truthy-default env, no guard, prod config (provable) | serious | **fatal** | **fatal** |
| Debug env-driven / dev-only settings file †(needs-check) | minor | serious | serious |
| Stack trace / internal paths / SQL / secrets returned to client (provable, sensitive content) | minor | serious | **fatal** |
| Generic exception *message* (no internals) returned to client (provable) | minor | minor | serious |
| Source-map config emits public maps †(needs-check) | N-A | minor | minor |
| Floating promise on a hot path (route/render/module-init) that can reject (provable) | minor | **fatal** | **fatal** |
| Floating promise / un-awaited coroutine in non-critical / background path (provable) | minor | serious | serious |
| Unresolved-callee bare call (may be a promise) †(needs-check) | minor | minor | serious |
| Promise in boolean position (callee resolved async) (provable) | minor | serious | serious |
| Unsafe optional chaining — crash form `(a?.b).c` (provable) | minor | serious | serious |
| Optional-chaining wrong-value `a?.b + 1` → NaN (provable) | minor | minor | minor |
| Swallow-and-continue global handler (provable) | minor | serious | serious |
| No error observability on a Scale server †(needs-check) | N-A | N-A | serious |
| No root React Error Boundary / missing `global-error.tsx` †(needs-check) | minor | serious | serious |
| try/catch around `use()` / child render where only a boundary works (provable) | minor | minor | serious |
| Swallowed exception (empty catch / `except: pass` / caught-not-logged-not-recovered) (provable) | minor | minor | serious |
| Over-broad / bare `except:` (not at a converting boundary) (provable) | minor | minor | serious |
| Error/catch path logs sensitive data (`req.body`/headers/exception w/ secrets) (provable) | minor | serious | **fatal** |
| Network call with no timeout — provable client, sync request path (provable) | minor | serious | serious |
| Network call with no timeout — wrapper/instance/signal may supply †(needs-check) | minor | minor | serious |
| Unbounded retry / resource without cleanup †(needs-check) | N-A | minor | serious |

Notes:
- **Debug-mode-in-prod is the top-tier finding** — Werkzeug debugger = RCE + traces to real end
  users. Only the **provable literal/truthy-default with no guard in production config** is
  `fatal`-eligible (Codex's "confirmed exposure" approximated by "provable as written, no env
  guard"). The env-driven / dev-file form is `needs-check` and capped at serious.
- **Stack-trace-to-client severity is content-gated** (per Codex): sensitive content (stack /
  internal paths / SQL / secrets) → `fatal` at Scale; a generic message with no internals stays
  serious.
- **Floating promise on a hot path that can reject is fatal-eligible at Launch-ready+** (per
  CLAUDE, reconciling with tiers.md "no crash paths"): an unhandled rejection crashes the Node
  process by default. Background fire-and-forget stays serious/minor.
- **Critical-path modifier** can bump swallowed-exception / missing-timeout / leak rows on
  payment/auth/write paths (e.g. a swallowed `charge_card` failure is serious at Launch-ready,
  not minor) — see Blast-radius modifiers.
- **Error-path logging of sensitive data** is the reliability/security overlap that fell between
  modules; it is first-class here and cross-references input-data-safety (no duplicate verdict).
- Every `needs-check` row is **capped at serious** regardless of tier (honesty rule).

---

## Section 4 — Calibrated examples

**Example 1 — Flask debug in prod (top tier, provable).**
```python
# app.py  (tracked, no env guard)
app.run(host="0.0.0.0", debug=True)
```
→ **fatal at Launch-ready and Scale** (serious at Hobby). `provable`. Werkzeug's debugger
serves an interactive traceback console to anyone who triggers an error — full stack traces in
the browser plus arbitrary code execution. The canonical thing a vibe-coder ships by accident.
*(Contrast: `DEBUG = config('DEBUG', default=True)` is the SAME finding — a truthy default ships
debug-on when the var is unset. But `DEBUG=True` in `settings_dev.py` is `needs-check`, capped
at serious — confirm prod uses a different module.)*

**Example 2 — `void` does not handle a hot-path promise (the false-negative trap, provable).**
```ts
app.post("/checkout", (req, res) => {
  void chargeCard(req.body)   // route handler; reject is unhandled → can crash the process
  res.send("ok")
})
```
→ **fatal at Launch-ready/Scale**, minor at Hobby. `provable` (callee is a same-repo async fn on
a request hot path). `void` silences the linter, not the runtime: if `chargeCard` rejects it is
an unhandled rejection that crashes the Node process — and the critical-path modifier applies
(payment). The same `void backgroundLog()` in a non-critical script stays serious. Treat
`void p()` as **still floating**, never as a fix.

**Example 3 — swallowed exception on a payment path (provable + critical-path bump).**
```python
try:
    charge_card(order)
except Exception:    # broad catch
    pass             # swallowed — no log, no rethrow, no recovery
```
→ **serious at Launch-ready** (bumped from minor by the payment critical-path modifier),
**fatal-adjacent at Scale**. `provable`. ONE consolidated finding (broad-catch + swallowed
combined, highest severity), not three. A failed charge looks like success and no one is told —
exactly the tier's "obvious failure on real data" bar. *(A `except Exception:` that logged and
returned a 500 at a request boundary would NOT be flagged — boundary-converting is valid.)*

**Example 4 — React app with try/catch around a fetch but no Error Boundary (needs-check anchor).**
```tsx
function Profile() {
  try { return <UserCard user={use(fetchUser())} /> }   // try/catch CANNOT catch a render throw
  catch { return <Spinner/> }
}
// ...no componentDidCatch / react-error-boundary / app/global-error.tsx anywhere in the repo
```
→ **serious, `needs-check` at Launch-ready** (minor at Hobby). The try/catch is a false sense of
safety: a render-phase throw or a rejected `use()` promise is caught **only** by an Error
Boundary, and the repo has none near the root. `needs-check` because we can't prove from a
static read which component the missing boundary should wrap (ancestry/router topology) — so it
is capped at serious, reported as "no boundary found; try/catch won't catch render throws —
add `react-error-boundary` / `global-error.tsx`". This anchors the highest-variance judgment in
the module (absence + ancestry), mirroring the secrets module's needs-check anchor.

---

## Section 5 — Evidence + fix

Evidence uses the pinned schema verbatim: `"<path>:<line> — <one-line description>"`, plus
`confidence: confirmed | needs-check`.

**Citation rule for absence findings (per CLAUDE).** An absence has no offending line. Cite the
**app root** with no line number (or `:0`), where "app root" = each file that instantiates the
server (`express()`, `createServer`, `Fastify()`, `new Koa()`, `lambda_handler`) or mounts the
React root (`createRoot`, `ReactDOM.render`, `app/layout.tsx`). **Emit exactly ONE absence
finding per detected app root** (dedup rule): a monorepo with three Express apps that all lack a
converting error path / observability sink yields three findings, one per root, deterministically
— so two runs yield the same verdict.

Fix wording adapts to comm level (Q5). Per finding type:

| Finding | Evidence example | Fix (senior) | Fix (non-technical) |
| --- | --- | --- | --- |
| Flask/Django debug in prod (literal/truthy-default) | `app.py:42 — Flask app.run(debug=True), no env guard` · confirmed | `debug=False`; read from env with a **False** default; never enable Werkzeug debugger in prod | "Turn off debug mode before launch — right now any error shows your code and lets people run commands on your server." |
| Debug env-/dev-file driven | `settings_dev.py:5 — DEBUG=True in dev settings; confirm prod module` · needs-check | Confirm the prod settings module sets `DEBUG=False`; default the env read to False | "Looks like debug might be on — double-check your production settings turn it off." |
| Stack trace / internals to client | `routes/api.ts:88 — caught err.stack returned in res.json (catch e)` · confirmed | Return a generic message + log the stack server-side; never serialize the caught exception | "Don't send the raw error to users — show 'Something went wrong' and keep the details in your logs." |
| Floating promise (hot path) | `routes/checkout.ts:30 — void chargeCard() in route handler; rejection unhandled` · confirmed | `await` it (or `.catch` + handle); `void` is not a fix | "This payment runs without checking if it failed and can crash your server — add `await` so it waits and catches errors." |
| Un-awaited coroutine (Python) | `worker.py:19 — sync_orders() coroutine called without await; body never runs` · confirmed | `await sync_orders()` or `asyncio.create_task(...)` and keep a reference | "This task never actually runs — it needs `await`." |
| Optional-chaining crash | `ui/Cart.tsx:15 — (cart?.items).length throws when cart is undefined` · confirmed | Chain through: `cart?.items?.length`, or guard first | "If this data is missing the page crashes — handle the empty case." |
| Swallow-and-continue global handler | `server.ts:8 — uncaughtException handler logs but does not exit/restart` · confirmed | Log → graceful shutdown → let the supervisor restart; don't continue with corrupt state | "After a serious crash the server keeps running in a broken state — let it restart cleanly instead." |
| No error observability (Scale) | `server.ts — no Sentry / central logger.error on a Scale server` · needs-check | Wire an error tracker (Sentry) + structured `logger.error` in a central handler | "Add error tracking so you find out when something breaks in production." |
| No root Error Boundary | `src/App.tsx — no Error Boundary / global-error.tsx near root` · needs-check | Wrap the tree in `react-error-boundary` or add `app/global-error.tsx` (try/catch can't catch render-phase throws — eslint-react rationale) | "Add a fallback screen so one broken component doesn't blank out the whole app." |
| Swallowed exception | `jobs/sync.py:51 — except Exception: pass (no log/rethrow/recovery)` · confirmed | Log + rethrow, or recover explicitly; at a boundary, convert to a controlled failure | "Don't silently ignore errors here — at least log them so you know when this breaks." |
| Over-broad / bare except | `worker.py:12 — bare except: also catches KeyboardInterrupt/SystemExit` · confirmed | Catch a specific type, or `except Exception` only at a boundary that logs+converts; in JS, `if (!(e instanceof X)) throw e` | "Catch the specific error you expect, not everything — this hides real bugs." |
| Error path logs sensitive data | `auth.ts:40 — catch logs req.headers (Authorization) to console` · confirmed | Redact before logging; log an ID, never the raw request/exception with secrets (see input-data-safety) | "Your error logs are recording passwords/tokens — log an ID instead so secrets don't leak into logs." |
| No timeout on network call | `client.py:9 — requests.get() has no timeout (can hang forever)` · confirmed | `requests.get(url, timeout=5)`; for `fetch`, pass `AbortSignal.timeout(5000)` (fetch has no `timeout` option) | "Add a time limit to this request so the app doesn't freeze if the other server is slow." |

Honesty floor: only `provable` findings may be `fatal`. `needs-check` rows (env-/dev-file debug,
unresolved-callee calls, source-map config, no observability, React boundary, discarded
`create_task`, wrapper-maybe timeouts, unbounded retry, resource cleanup) are reported as
"likely / couldn't verify — check X" and capped at `serious`; they never silently hard-cap the
verdict.

---

## Review fold

Two independent reviews were run on the prior draft (CLAUDE: revise; Codex: reject). Both
produced changes. Resolution log:

### CLAUDE review (accepted)
- **[fatal] Response-leak regex leaky + blind** — ACCEPTED. Split into A1 (provable, keyed off
  the caught-exception binding `catch(X)`/`except … as X`, AST/taint over fluent + multiline +
  template-literal chains, framework-aware sinks: Fastify `reply`, Koa `ctx.body`, NestJS
  filters, Next/Web `Response.json`, GraphQL `formatError`) and A2 (bare `.message`/`str(e)`
  with no exception provenance → `needs-check`, dropping the generic `.message` branch).
- **[serious] Truthy-default env-read DEBUG** — ACCEPTED. Added a provable-dangerous-default
  sub-detector (`default=True`, `getenv(...,'True')`, `or True`) for Flask + Django, classified
  same as hardcoded `True`; `needs-check` reserved for safe/False/no-default env reads.
- **[serious] Floating promise vs tiers.md crash bar** — ACCEPTED. Split floating-promise by
  call-site: hot path (route/render/module-init) that can reject → `fatal`-eligible at
  Launch-ready+; background fire-and-forget stays serious/minor. Reconciled the wording with
  tiers.md "no crash paths".
- **[serious] Provable claims need type info** — ACCEPTED. Floating-promise provable scoped to
  same-repo `async` decls + allowlist; unknown callee → `needs-check`. `fetch` timeout corrected
  (no native `timeout` option → `needs-check` for fetch; provable only `requests.get/post`);
  Section-5 fix text fixed.
- **[serious] Absence findings have no file:line** — ACCEPTED. Added the app-root citation rule
  (no line / `:0`) + one-finding-per-app-root dedup, with "app root" defined.
- **[minor] Drop `.map` file-presence** — ACCEPTED. Dropped; kept config-flag-only source-map
  check.
- **[minor] Error-path logs sensitive data** — ACCEPTED. Added as a first-class finding type
  with a cross-reference (not duplicate) to input-data-safety.
- **[minor] No needs-check calibrated example** — ACCEPTED. Added Example 4 (React try/catch +
  no boundary → serious `needs-check`).
- **[minor] "imported AND used" not mechanical** — ACCEPTED. Added the mechanical proxy
  (identifier appears outside the import statement) with the accepted rare-FP note.

### Codex review (accepted / partially accepted / reconciled)
- **DEBUG/Werkzeug fatal vs runtime exposure** (critical + high) — RECONCILED, not rejected.
  Kept `fatal` only for the provable literal/truthy-default with no env guard in production
  config (provable-as-written; Bandit B201; the design's provable-in-source-may-be-fatal rule);
  env-/dev-file forms → `needs-check`, capped at serious — which is Codex's "otherwise cap at
  serious". Reasoning documented in Section 2A and Section 3 notes.
- **Global-handler absence is often correct; continuing corrupts state** (critical + high) —
  ACCEPTED. Reframed detector C: no longer flags mere absence; instead flags (a) swallow-and-
  continue global handlers as a provable anti-pattern, and (b) missing error *observability* at
  Scale as `needs-check`. Folded in the "frameworks already convert to 500" point.
- **Flask/Django regex misses aliases/env/manifests/inherited; flags dev/test files** — ACCEPTED.
  Broadened forms, added dev/test settings-file exclusion, marked non-literal/computed/imported
  as `needs-check`.
- **Response regexes miss frameworks/serializers/indirect flow; `.message`/`str(e)` not
  sensitive; `json({error:err})` may be `{}`** — ACCEPTED. Folded into A1/A2 (binding-keyed,
  framework-aware) + serialization `needs-check` caveat + content-based severity.
- **No Python async detectors** — ACCEPTED. Added section B-py (un-awaited coroutine provable;
  discarded `create_task` / unread task exception `needs-check`).
- **Floating-promise misses `.then` w/o catch, async forEach, stored-unconsumed; call syntax
  can't prove Promise; `void`/`if(p())` not always unhandled/provable** — ACCEPTED. Added
  `.then`-without-catch and async-forEach (provable); stored-unconsumed and `void`-unknown-callee
  and `if(asyncFn())`-unresolved → `needs-check`.
- **Optional chaining: `a?.b+1` is NaN not throw; `a?.b()` / `a?.b[0]` don't throw** — ACCEPTED.
  Separated crash form `(a?.b).c`/`(a?.b)[0]`/destructure (provable crash) from wrong-value
  `a?.b + 1` (NaN, minor); removed `a?.b()` and `a?.b[0]` from crash patterns.
- **Boundary file doesn't prove it wraps root; `error.tsx` ≠ root; try/catch-JSX too broad** —
  ACCEPTED. Lowered boundary detector to `needs-check` with ancestry caveat; added
  `global-error.tsx` for App Router; narrowed the provable try/catch to `use()` / child-render.
- **"not logged or rethrown" over-flags; log token ≠ handled; `except Exception` valid at
  boundaries; JS "catch specific type" not expressible; one defect → multiple findings** —
  ACCEPTED. Refined swallowed detector (real logging *call*, control-flow recovery exempt),
  boundary-aware broad-catch, JS in-body-discrimination fix, and the consolidation/precedence
  rule (one finding per catch block).
- **Missing-timeout: wrappers/instances/AbortSignal supply one; missing clients
  (httpx/aiohttp/got/undici/SDK)** — ACCEPTED. Provable only for known-param clients with no
  wrapper in scope; added the client catalog; `needs-check` when a configured instance/signal
  may exist.
- **Resource-without-finally / unbounded-retry not mechanically actionable** — ACCEPTED.
  Specified per-language acquire/release pairs and a concrete retry-loop shape; both `needs-check`.
- **Swallowed payment/auth/write only minor; missing timeout only minor; severity fixed by type
  despite blast-radius claim** — ACCEPTED. Added the Blast-radius modifiers section
  (critical-path bump, exposure bump, content gate, frequency/recovery) and raised the relevant
  table cells.
- **Raw exception text always fatal at Scale even with no sensitive data** — ACCEPTED. Content-
  gated: only sensitive content reaches Scale-fatal; generic message stays serious.
- **Backend-import gate misses stdlib/serverless/wrappers; map-presence ≠ deployed; tests/dead
  code flagged as confirmed; "applies broadly" over-promises languages** — ACCEPTED. Broadened
  applies-when to entrypoint detection (stdlib servers, serverless handler signatures); dropped
  map-presence; added the reachability/exclusion skip-list gate before `confirmed`; declared
  JS/TS + Python as the supported languages with an explicit coverage-limitation note for others.

### Rejected / not adopted
- None outright rejected. The single point requiring judgment — Codex's "reserve fatal for
  confirmed production exposure" for debug mode — was **reconciled** rather than rejected: the
  provable literal-with-no-guard stays fatal-eligible (it is provable-as-written and is the
  canonical accidental ship), while every env-/dashboard-/dev-file-dependent form is
  `needs-check` and capped at serious, satisfying the honesty rule and Codex's concern for the
  non-provable cases.
