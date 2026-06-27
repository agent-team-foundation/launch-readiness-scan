# Error handling & reliability

Key: `error-handling`. Evidence schema (pinned in SKILL.md, reused verbatim):
`"<path>:<line> — <one-line description>"` plus `confidence: confirmed | needs-check`.

Scope: unhandled async/promise rejections, no error boundary, crashes on edge cases, leaking
stack traces / debug surfaces to users, and error-path handling that swallows failures or logs
sensitive data.

**Supported languages:** JS/TS and Python have mechanical detectors. For other languages, run
only the universal catch smells (empty / bare / swallowed) best-effort and emit:
`Error-handling deep checks: limited — only JS/TS and Python have mechanical detectors; <lang> checked for swallowed/over-broad-catch only.`

---

## 1. Applies when

Applies **broadly** — the gate selects *which* detectors fire, not whether the vertical runs.

- **Always** if executable code is present (JS/TS, Python). Catch-smell and unhandled-async
  detectors are language-driven.
- **Server detectors** (debug-leak, stack-trace-to-client, timeouts, global handler,
  observability) fire when a **network-facing entrypoint** exists — detect by entrypoint, not
  only by framework import:
  - framework imported AND used: `express`, `fastify`, `koa`, `nest`, `next` route/api, `flask`,
    `django`, `fastapi`, `aiohttp`, `starlette`; OR
  - stdlib server: `http.createServer`, Python `http.server` / `BaseHTTPRequestHandler`,
    `socketserver`; OR
  - serverless handler: `exports.handler = async (event, context)`, `export async function
    GET/POST(req)`, `def handler(event, context):`, `def lambda_handler(...)`.
- **React detectors** (root Error Boundary, render try/catch misuse) fire when `react` /
  `next` / `react-dom` is imported AND used.

**"Imported AND used" = mechanical proxy:** the import identifier appears **at least once
outside the import line** (JSX tag, hook call, `app.get`/`@app.route`/`@app.errorhandler`
decorator, `new Framework()`). No dead-code analysis. Import present but usage unclear →
applies, finding `needs-check`.

**Reachability gate before `confirmed`:** a hit is `confirmed` only if in reachable application
source. Downgrade to `needs-check` (or drop) any hit in: `__tests__/`, `*.test.*`, `*.spec.*`,
`tests/`, `fixtures/`, `mocks/`, `e2e/`, `*.example.*`, `examples/`, `*.sample`, `vendor/`,
`dist/`, `build/`, `.next/`, `out/`, `*.min.js`, lockfiles, or a file no entrypoint imports.

**N/A wording** (no runnable application code at all):
`N/A — No executable application code detected; error handling not applicable.`
Sub-detectors that don't apply emit a scoped note, e.g.
`React Error Boundary check: N/A — no React UI detected.` ·
`Server error-handling checks: N/A — no network-facing entrypoint detected.`

---

## 2. What to look for

Each pattern is `provable` (static read; eligible for `fatal`) or `needs-check` (needs
runtime / dashboard / wiring / type resolution; capped at `serious`, never a silent hard-cap).
**If a claim needs type/symbol resolution we can't do statically → `needs-check`, not a silent
flag.**

### A. Debug / stack-trace leakage to users

- **Flask/Django debug mode** —
  - `provable` (fatal-eligible): a literal-true with no env guard in production config —
    `app.run(..., debug=True)`, `app.debug = True`, `app.config['DEBUG'] = True`,
    `^\s*DEBUG\s*=\s*True` in the active settings module.
  - `provable` **truthy-default env read** (same class as hardcoded True): `os.getenv('DEBUG',
    'True')`, `config('DEBUG', default=True)`, `... or True` — unset-in-prod ⇒ debug on.
  - `needs-check`: env-/config-/CLI-/manifest-driven (`FLASK_ENV`, `FLASK_DEBUG=1`, Compose/k8s
    env, `--debug`), an env read with a **safe/False/no default**, or `DEBUG=True` in a dev/test
    settings file (`settings_dev.py`, `settings/local.py`, `*_test.py`) — report which module to
    confirm. Imported/inherited/computed `DEBUG` → resolve the active module if cheap, else
    `needs-check`.
- **Exception internals returned to the client** — two detectors:
  - **A1 `provable`** — key off the **caught exception binding** (`catch (X)` / `except … as X`).
    Flag when a response sink receives `X.stack` / `X` / `str(X)` / `repr(X)` /
    `traceback.format_exc()` (and `X.message` only when `X` is the caught binding). Response
    sinks (framework-aware): `res.send|json|end`, Fastify `reply.send` / `reply.code(..).send`,
    Koa `ctx.body =`, NestJS filter `response.json|send`, Next/Web `Response.json` / `new
    Response(...)`, FastAPI/Starlette `return Response(...)`, Flask `return body, 500`, GraphQL
    `formatError`. Resolve over fluent/multiline chains and template literals
    (`` res.send(`${X.stack}`) ``) via the binding, not a single line.
  - **A2 `needs-check`** — a bare `.message` / `str(e)` sink with **no** caught-exception
    provenance. `res.send({ data: user.message })` is a legit `message` field → not a finding.
  - **Serialization caveat `needs-check`:** `res.json({ error: err })` may serialize a native
    `Error` to `{}` — `needs-check` unless a custom serializer/`toJSON` exposes `.stack`.
  - **Severity by content, not name:** stack / internal paths / SQL / secrets = high; a generic
    message with no internals = lower.
- **Source maps to prod** — `needs-check`, **config-flag only** (do NOT use `.map`-file
  presence — gitignored / build-local). Flag `productionBrowserSourceMaps: true`,
  `sourcemap: true`, `devtool: 'source-map'` in next/vite/webpack/rollup config. Minor unless it
  provably exposes sensitive source.

### B. Unhandled async (JS/TS)

- **Floating promise** —
  - `provable`: bare-statement call, not awaited/`.then().catch()`/assigned, to (a) a same-repo
    `async`-declared fn, OR (b) the allowlist (`fetch`, `axios(...)`/`axios.get|post`, `prisma.*`,
    `supabase.*`, `.save|create|update()` on an ORM model, `fs.promises.*`, `db.query(...)`).
  - `needs-check`: callee is an **unknown function** (most bare calls are synchronous). Never a
    silent flag — report "verify this returns a Promise".
  - `void p()`: `provable` floating when `p` is allowlist/async-decl; `needs-check` when callee
    unknown or it handles its own rejection. `void` is **never a fix**.
  - Also `provable`: `.then(onFulfilled)` with **no `.catch`/no 2nd arg**; an `async` fn passed
    to `Array.prototype.forEach`. A promise **stored but never consumed** → `needs-check`.
- **Promise in boolean position** — `provable` only if callee resolves async/allowlist; else
  `needs-check`. `if (asyncFn())`, `asyncFn() ? : `, `!asyncFn()`.
- **Unsafe optional chaining** —
  - CRASH `provable`: member access on the short-circuited result **outside** the chain —
    `(a?.b).c`, `(a?.b)[0]`, `const {x} = a?.b`. Throws when `a?.b` is `undefined`.
  - NOT a crash: `a?.b()` and `a?.b[0]` (still inside the chain) — do not flag as crashes.
  - WRONG-VALUE `provable` (separate, minor): `a?.b + 1` → `NaN`, not a throw.

### B-py. Unhandled async (Python)

- **Un-awaited coroutine** — `provable`. Call to an `async def` on its own line, not awaited,
  not in `create_task`/`gather`/`ensure_future` (body never runs).
- **Discarded `create_task`** — `needs-check`. `asyncio.create_task(coro())` result not stored
  (can be GC'd, exception lost; ruff `RUF006`).
- **Task exception never retrieved** — `needs-check`. `gather(...)` with no `return_exceptions`
  handling, or a task whose `.result()`/`.exception()` is never read.

### C. Server error handling + observability

- Do **NOT** flag mere absence of a global handler (frameworks already convert uncaught request
  errors to 500s; a continuing `uncaughtException` handler is itself dangerous).
- **Swallow-and-continue global handler** — `provable` anti-pattern.
  `process.on('uncaughtException'|'unhandledRejection', …)` that logs and does **not**
  `process.exit` / rethrow / let a supervisor restart — continuing can corrupt state.
- **No error observability on a Scale server** — `needs-check`. No error-tracking SDK
  (`Sentry`/`@sentry/*`), no central `logger.error`, no framework error hook → "you won't know
  when it breaks". Cross-reference observability module; do not duplicate its verdict.

### D. React error boundary

- **No Error Boundary protecting the root** — `needs-check` (finding *a* boundary doesn't prove
  it wraps the root/route). Search for ANY `componentDidCatch` / `getDerivedStateFromError`,
  `react-error-boundary`, or framework equivalent. Zero anywhere on a React app → report. Next
  App Router: `error.tsx` is **segment-scoped**; root-layout failures need `app/global-error.tsx`
  — check for it. Boundary found but ancestry unresolved → "couldn't confirm it wraps the root".
- **try/catch where only a boundary works** — `provable`, **narrow**: a try/catch wrapping a
  `use(promise)` hook call, or whose body is only a child-component render relied on to catch a
  render-phase throw. A try/catch around synchronous local computation is **not** flagged. Use
  the eslint-react rationale in the fix.

### E. Swallowed exceptions

- **Empty catch** — `provable`. JS `catch (e) {}` / `catch {}`; Python `except …: pass` /
  `except …: continue`.
- **Caught but not logged, rethrown, or recovered** — `provable`, refined. Flag ONLY when the
  catch body has **all** of: no real logging **call** (an actual `logger.error(...)` /
  `console.error(...)`, not a substring), AND no `throw`/`raise`/re-return, AND **no meaningful
  recovery** (no fallback return, no retry, no sentinel/default, no expected-error branch). A
  catch that returns a fallback is handled. Unclear recovery → `needs-check`.

### F. Over-broad catch

- **Bare `except:`** — `provable` (E722/W0702; also eats `KeyboardInterrupt`/`SystemExit`).
- **`except Exception:`** — `provable` only when swallowed/over-broadening. **Valid at a
  process/request/job boundary that logs + converts to a controlled failure** (returns 500,
  marks job failed) → not flagged (or `needs-check` if the boundary is unclear).
- **JS catch-all that swallows** — `provable`. Fix is **in-body discrimination**
  (`if (!(e instanceof FooError)) throw e`) or rethrow — NOT "catch a specific type" (not
  expressible in JS).
- **Consolidation:** emit **ONE finding per catch block** at the **highest applicable severity**
  (a bare empty catch is empty + broad + swallowed → one combined finding, never three).

### G. Missing timeouts / resource guards

- **Network call with no timeout** — `provable` only for a known-param client with no
  wrapper/config in scope; else `needs-check`.
  - `provable`: Python `requests.get/post/...(...)` with no `timeout=` (B113).
  - Client catalog: Python `requests`, `httpx`, `aiohttp`, `urllib`; JS `fetch`, `axios`,
    `got`, `undici`, `http.request`.
  - **`fetch` has NO `timeout` option** → a `fetch` with no `signal` is `needs-check` (a wrapper
    / `AbortSignal` may be wired elsewhere). Fix uses `AbortSignal.timeout(ms)`, never a
    `timeout` option.
  - Configured instance escapes: `axios.create({ timeout })`, `httpx.Client(timeout=…)`, a
    wrapper module → calls through it are not findings; `needs-check` if the wrapper can't be
    resolved.
- **Unbounded retry** — `needs-check`. A `while True:` / `while(true)` / `for(;;)` retrying an
  I/O call with no termination counter, deadline, cancellation, or backoff.
- **Resource without guaranteed release** — `needs-check`. Python `open(...)` not in a `with`
  and not `.close()`d in `finally`; a DB conn/cursor/lock acquired with no `with`/`try-finally`;
  JS file handle/stream/DB client opened with no `finally` close.

### Blast-radius modifiers (apply on top of the base table)

- **Critical-path bump (+1 level):** a swallowed exception, missing timeout, or leak on a
  **payment/auth/data-write** path (`/login`, `/checkout`, `stripe.*`, `charge*`, DB
  write/`UPDATE`/`DELETE`).
- **Exposure bump:** a leak/timeout on a public, unauthenticated handler is worse than in an
  internal script.
- **Content gate (down):** raw exception text with no sensitive content (no stack/internal
  paths/secrets) does not reach `fatal` at Scale — stays serious.
- **Frequency/recovery:** a hot-path finding (route/render/module-init) that can reject and
  crash the process is worse than non-critical background fire-and-forget.

---

## 3. Per-tier severity table

Cells = base `fatal | serious | minor | N-A`; the modifiers above adjust within a column.
`needs-check` rows are **capped at serious** (honesty rule), marked †.

| Finding | Hobby / Demo | Launch-ready | Scale / Commercial |
| --- | --- | --- | --- |
| Debug literal-True / truthy-default env, no guard, prod config (provable) | serious | **fatal** | **fatal** |
| Debug env-driven / dev-only settings file †(needs-check) | minor | serious | serious |
| Stack / internal paths / SQL / secrets returned to client (provable, sensitive) | minor | serious | **fatal** |
| Generic exception message (no internals) to client (provable) | minor | minor | serious |
| Source-map config emits public maps †(needs-check) | N-A | minor | minor |
| Floating promise on a hot path (route/render/init) that can reject (provable) | minor | **fatal** | **fatal** |
| Floating promise / un-awaited coroutine in background path (provable) | minor | serious | serious |
| Unresolved-callee bare call (may be a promise) †(needs-check) | minor | minor | serious |
| Promise in boolean position, callee resolved async (provable) | minor | serious | serious |
| Unsafe optional chaining — crash `(a?.b).c` (provable) | minor | serious | serious |
| Optional-chaining wrong-value `a?.b + 1` → NaN (provable) | minor | minor | minor |
| Swallow-and-continue global handler (provable) | minor | serious | serious |
| No error observability on a Scale server †(needs-check) | N-A | N-A | serious |
| No root React Error Boundary / missing `global-error.tsx` †(needs-check) | minor | serious | serious |
| try/catch around `use()` / child render where only a boundary works (provable) | minor | minor | serious |
| Swallowed exception (empty / `except: pass` / caught-not-logged-not-recovered) (provable) | minor | minor | serious |
| Over-broad / bare `except:` not at a converting boundary (provable) | minor | minor | serious |
| Error/catch path logs sensitive data (`req.body`/headers/exception w/ secrets) (provable) | minor | serious | **fatal** |
| Network call no timeout — provable client, sync request path (provable) | minor | serious | serious |
| Network call no timeout — wrapper/instance/signal may supply †(needs-check) | minor | minor | serious |
| Unbounded retry / resource without cleanup †(needs-check) | N-A | minor | serious |

Notes:
- Debug-in-prod is fatal-eligible only in the **provable literal/truthy-default, no-guard, prod
  config** form (Werkzeug debugger = RCE + traces to real users). Env-/dev-file forms are
  `needs-check`, capped at serious.
- Stack-trace severity is **content-gated**: sensitive content → fatal at Scale; generic message
  stays serious.
- A floating promise on a hot path that can reject is fatal-eligible at Launch-ready+ (unhandled
  rejection crashes the Node process — tiers.md "no crash paths"). Background fire-and-forget
  stays serious/minor.
- The **critical-path modifier** bumps swallowed/timeout/leak rows on payment/auth/write paths
  (e.g. swallowed `charge_card` = serious at Launch-ready, not minor).
- Every † row is capped at serious regardless of tier.

---

## 4. Calibrated examples

**Example 1 — Flask debug in prod (top tier, provable).**
```python
# app.py  (tracked, no env guard)
app.run(host="0.0.0.0", debug=True)
```
→ **fatal at Launch-ready/Scale** (serious at Hobby). `provable`. Werkzeug's debugger serves an
interactive traceback console — full stack traces in the browser + arbitrary code execution.
`DEBUG = config('DEBUG', default=True)` is the **same** finding (truthy default ships debug-on
when unset). But `DEBUG=True` in `settings_dev.py` is `needs-check`, capped at serious.

**Example 2 — `void` on a hot-path promise (false-negative trap, provable).**
```ts
app.post("/checkout", (req, res) => {
  void chargeCard(req.body)   // route handler; reject is unhandled → can crash the process
  res.send("ok")
})
```
→ **fatal at Launch-ready/Scale**, minor at Hobby. `provable` (same-repo async fn on a request
hot path) + critical-path modifier (payment). `void` silences the linter, not the runtime. The
same `void backgroundLog()` in a non-critical script stays serious. `void` is never a fix.

**Example 3 — swallowed exception on a payment path (provable + critical-path bump).**
```python
try:
    charge_card(order)
except Exception:    # broad catch
    pass             # swallowed — no log, no rethrow, no recovery
```
→ **serious at Launch-ready** (bumped from minor by the payment modifier), escalating at Scale.
`provable`. **ONE** consolidated finding (broad-catch + swallowed, highest severity), not three.
A failed charge looks like success and no one is told. An `except Exception` that logged and
returned a 500 at a request boundary would NOT be flagged.

**Example 4 — React try/catch around a fetch, no Error Boundary (needs-check anchor).**
```tsx
function Profile() {
  try { return <UserCard user={use(fetchUser())} /> }   // try/catch can't catch a render throw
  catch { return <Spinner/> }
}
// ...no componentDidCatch / react-error-boundary / app/global-error.tsx anywhere in the repo
```
→ **serious, `needs-check` at Launch-ready** (minor at Hobby). The try/catch is false safety: a
render-phase throw or rejected `use()` promise is caught only by an Error Boundary, and the repo
has none. `needs-check` — we can't prove statically which component the missing boundary should
wrap (ancestry/router topology) — so capped at serious. Report: "no boundary found; try/catch
won't catch render throws — add `react-error-boundary` / `global-error.tsx`".

---

## 5. Evidence + fix

Evidence = `"<path>:<line> — <one-line description>"` + `confidence: confirmed | needs-check`.

**Absence-finding citation:** an absence has no offending line. Cite the **app root** (no line
/ `:0`) where "app root" = each file instantiating the server (`express()`, `createServer`,
`Fastify()`, `new Koa()`, `lambda_handler`) or mounting the React root (`createRoot`,
`ReactDOM.render`, `app/layout.tsx`). Emit **exactly one absence finding per detected app root**
(a monorepo with three Express apps lacking a converting error path → three findings, one per
root) so re-runs are deterministic.

Fix wording adapts to comm level (Q5: senior → file:line + exact fix; non-technical → plain).

| Finding | Evidence example | Fix (senior) | Fix (non-technical) |
| --- | --- | --- | --- |
| Debug in prod (literal/truthy-default) | `app.py:42 — Flask app.run(debug=True), no env guard` · confirmed | `debug=False`; read env with a **False** default; never enable Werkzeug debugger in prod | "Turn off debug mode before launch — right now any error shows your code and lets people run commands on your server." |
| Debug env-/dev-file driven | `settings_dev.py:5 — DEBUG=True in dev settings; confirm prod module` · needs-check | Confirm prod settings set `DEBUG=False`; default the env read to False | "Looks like debug might be on — double-check your production settings turn it off." |
| Stack / internals to client | `routes/api.ts:88 — caught err.stack returned in res.json (catch e)` · confirmed | Return a generic message + log the stack server-side; never serialize the caught exception | "Don't send the raw error to users — show 'Something went wrong' and keep the details in your logs." |
| Floating promise (hot path) | `routes/checkout.ts:30 — void chargeCard() in route handler; rejection unhandled` · confirmed | `await` it (or `.catch` + handle); `void` is not a fix | "This payment runs without checking if it failed and can crash your server — add `await` so it waits and catches errors." |
| Un-awaited coroutine (Python) | `worker.py:19 — sync_orders() coroutine called without await; body never runs` · confirmed | `await sync_orders()` or `asyncio.create_task(...)` keeping a reference | "This task never actually runs — it needs `await`." |
| Optional-chaining crash | `ui/Cart.tsx:15 — (cart?.items).length throws when cart is undefined` · confirmed | Chain through: `cart?.items?.length`, or guard first | "If this data is missing the page crashes — handle the empty case." |
| Swallow-and-continue global handler | `server.ts:8 — uncaughtException handler logs but does not exit/restart` · confirmed | Log → graceful shutdown → supervisor restart; don't continue with corrupt state | "After a serious crash the server keeps running broken — let it restart cleanly instead." |
| No error observability (Scale) | `server.ts — no Sentry / central logger.error on a Scale server` · needs-check | Wire an error tracker (Sentry) + structured `logger.error` in a central handler | "Add error tracking so you find out when something breaks in production." |
| No root Error Boundary | `src/App.tsx — no Error Boundary / global-error.tsx near root` · needs-check | Wrap the tree in `react-error-boundary` or add `app/global-error.tsx` (try/catch can't catch render-phase throws) | "Add a fallback screen so one broken component doesn't blank out the whole app." |
| Swallowed exception | `jobs/sync.py:51 — except Exception: pass (no log/rethrow/recovery)` · confirmed | Log + rethrow, or recover explicitly; at a boundary, convert to a controlled failure | "Don't silently ignore errors here — at least log them so you know when this breaks." |
| Over-broad / bare except | `worker.py:12 — bare except: also catches KeyboardInterrupt/SystemExit` · confirmed | Catch a specific type, or `except Exception` only at a boundary that logs+converts; in JS, `if (!(e instanceof X)) throw e` | "Catch the specific error you expect, not everything — this hides real bugs." |
| Error path logs sensitive data | `auth.ts:40 — catch logs req.headers (Authorization) to console` · confirmed | Redact before logging; log an ID, never the raw request/exception with secrets (see input-data-safety) | "Your error logs are recording passwords/tokens — log an ID instead so secrets don't leak into logs." |
| No timeout on network call | `client.py:9 — requests.get() has no timeout (can hang forever)` · confirmed | `requests.get(url, timeout=5)`; for `fetch`, pass `AbortSignal.timeout(5000)` (fetch has no `timeout` option) | "Add a time limit to this request so the app doesn't freeze if the other server is slow." |

**Honesty floor:** only `provable` findings may be `fatal`. `needs-check` rows (env-/dev-file
debug, unresolved-callee calls, source-map config, no observability, React boundary, discarded
`create_task`, wrapper-maybe timeouts, unbounded retry, resource cleanup) are reported as
"likely / couldn't verify — check X" and capped at `serious`; never a silent hard-cap.
