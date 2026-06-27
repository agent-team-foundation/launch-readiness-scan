# Error handling & reliability

Key: `error-handling`. Evidence schema (pinned in SKILL.md, reused verbatim):
`"<path>:<line> — <one-line description>"` plus `confidence: confirmed | needs-check`.

Scope (this module owns): unhandled async/promise rejections, swallow-and-continue / over-broad
catch, missing root error boundary, crashes on edge cases, returning exception internals (stack
traces) to users from a catch block, and missing timeouts / resource guards. (The debug-mode flag
and source maps are NOT here — owned by `deploy-config`.)

**Out of scope (defer, do NOT emit a `findings[]` row — cross-reference the owner):**
- **Sensitive data written to logs** (PII / secrets / `req.body` / headers in an error path) →
  owned by **`input-data-safety`**. Detecting it in a catch block is fine, but the verdict-
  contributing finding is theirs.
- **Error tracking / Sentry / central `logger.error` / health endpoint** ("you won't know when it
  breaks") → owned by **`observability`** (A1). This module emits nothing for it.

**Supported languages:** JS/TS and Python have mechanical detectors. For other languages, run
only the universal catch smells (empty / bare / swallowed) best-effort and emit:
`Error-handling deep checks: limited — only JS/TS and Python have mechanical detectors; <lang> checked for swallowed/over-broad-catch only.`

---

## 1. Applies when

Applies **broadly** — the gate selects *which* detectors fire, not whether the vertical runs.

- **Always** if executable code is present (JS/TS, Python). Catch-smell and unhandled-async
  detectors are language-driven.
- **Server detectors** (stack-trace-to-client / exception-internals leakage, timeouts, global
  handler) fire when a **network-facing entrypoint** exists — detect by entrypoint, not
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

### A. Stack-trace leakage to users (debug-mode flag & source maps are owned by `deploy-config`)

- **Debug-mode flag (`debug=True` / `DEBUG=True` / truthy-default env) and production source
  maps are NOT detected here** — they are config facts owned by **`deploy-config`** (`DC-DEBUG`,
  `DC-SOURCEMAP`), which resolves the prod-entrypoint vs `__main__`/dev-settings nuance. Per the
  ownership matrix, this module emits **no** `findings[]` row for them; if you need to mention the
  consequence ("debug on → tracebacks reach users"), cross-reference the deploy-config finding id.
  This module owns only the **code pattern** below — explicitly returning exception internals from
  a catch block, which is independent of the debug flag.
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

### C. Server error handling (error tracking deferred to `observability`)

- Do **NOT** flag mere absence of a global handler (frameworks already convert uncaught request
  errors to 500s; a continuing `uncaughtException` handler is itself dangerous).
- **Swallow-and-continue global handler** — `provable` anti-pattern.
  `process.on('uncaughtException'|'unhandledRejection', …)` that logs and does **not**
  `process.exit` / rethrow / let a supervisor restart — continuing can corrupt state.
- **Error tracking / "you won't know when it breaks" is NOT this module's fact.** Missing
  error-tracking SDK / Sentry / central `logger.error` is **owned solely by the `observability`
  module (A1)** — its applies-when gate (a server-capable deployable) is met by every server this
  module would key on, so `observability` is always in scope when a server entrypoint exists. This
  module emits **no** error-observability finding under any condition. Mention it in prose only if
  useful, cross-referencing `observability` A1's finding id; never add a `findings[]` row for it.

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

### Path classification (deterministic inputs to the severity table)

The per-tier table in §3 has **separate rows per path class** — there is no free-floating "+1
level" / "worse" modifier to apply by judgment. Classify each finding's path **once**, by these
mechanical predicates, then read the matching row. A finding belongs to the **highest** class it
matches (critical-path beats public-unauth beats background).

- **`critical-path`** — the offending statement is on a **payment / auth / data-write** path:
  file or route path matches `/login`, `/logout`, `/checkout`, `/pay`, `/billing`, `/auth`;
  OR the enclosing function/handler calls `stripe.*`, `charge*`, `refund*`, a password/token/
  session op; OR a DB write (`INSERT`/`UPDATE`/`DELETE`, `.save|create|update|delete()`).
- **`public-unauth`** — the offending statement is inside a network-facing handler (per §1 entry
  detection) with **no** auth gate resolvable in scope (no auth middleware / decorator / guard on
  the route). If auth wiring is off-repo / unresolved → treat as `public-unauth` but the finding
  is `needs-check` (capped at serious by the honesty rule).
- **`background`** — everything else: internal scripts, workers, fire-and-forget, module-init not
  reachable from a public handler.

**Content gate (already deterministic, keep applying):** stack-trace / leak severity is set by
*content*, not path — raw exception text with **no** sensitive content (no stack / internal paths
/ SQL / secrets) uses the "generic message" rows and **cannot reach `fatal`** at any tier.

**Can a confirmed `serious` become `fatal`?** Only by landing on a row whose cell is `fatal` at
the chosen tier — never by a modifier. The two confirmed escalations to `fatal` are enumerated
rows in §3: (a) **sensitive** stack/internals returned to client on any path → `fatal` at Scale;
(b) a **floating promise / un-awaited reject on a `critical-path` or `public-unauth` handler that
can crash the process** → `fatal` at Launch-ready+ . A confirmed-serious finding on a `background`
path stays `serious` — it does not float up. `needs-check` findings are capped at `serious` (†)
and can never become `fatal`, on any path.

---

## 3. Per-tier severity table

Cells = the final `fatal | serious | minor | N-A` for that finding **at that path class** — there
is no modifier to add on top. Where path class changes the verdict, the finding has **one row per
path class** (`critical-path` / `public-unauth` / `background`); classify the path once per §
"Path classification", then read the single matching cell. `needs-check` rows are **capped at
serious** (honesty rule), marked †.

| Finding | Hobby / Demo | Launch-ready | Scale / Commercial |
| --- | --- | --- | --- |
| Stack / internal paths / SQL / secrets returned to client — sensitive content, any path (provable) | minor | serious | **fatal** |
| Generic exception message (no internals) to client — content gate, any path (provable) | minor | minor | serious |
| Floating promise / un-awaited reject on `critical-path` or `public-unauth` handler that can crash the process (provable) | minor | **fatal** | **fatal** |
| Floating promise / un-awaited coroutine — `background` path (provable) | minor | serious | serious |
| Unresolved-callee bare call (may be a promise) †(needs-check) | minor | minor | serious |
| Promise in boolean position, callee resolved async (provable) | minor | serious | serious |
| Unsafe optional chaining — crash `(a?.b).c` (provable) | minor | serious | serious |
| Optional-chaining wrong-value `a?.b + 1` → NaN (provable) | minor | minor | minor |
| Swallow-and-continue global handler (provable) | minor | serious | serious |
| No root React Error Boundary / missing `global-error.tsx` †(needs-check) | minor | serious | serious |
| try/catch around `use()` / child render where only a boundary works (provable) | minor | minor | serious |
| Swallowed exception — `critical-path` (empty / `except: pass` / caught-not-logged-not-recovered) (provable) | minor | serious | **fatal** |
| Swallowed exception — `public-unauth` / `background` path (provable) | minor | minor | serious |
| Over-broad / bare `except:` not at a converting boundary — `critical-path` (provable) | minor | serious | serious |
| Over-broad / bare `except:` not at a converting boundary — `public-unauth` / `background` (provable) | minor | minor | serious |
| Network call no timeout — provable client, sync request path, `critical-path` (provable) | minor | serious | **fatal** |
| Network call no timeout — provable client, sync request path, `public-unauth` / `background` (provable) | minor | serious | serious |
| Network call no timeout — wrapper/instance/signal may supply †(needs-check) | minor | minor | serious |
| Unbounded retry / resource without cleanup †(needs-check) | N-A | minor | serious |

Notes:
- **Debug-mode flag & source maps are owned by `deploy-config`** (`DC-DEBUG`/`DC-SOURCEMAP`) — not
  rows here. This module's debug-adjacent finding is only the **code pattern** of returning
  exception internals from a catch (the two content-gated rows above).
- Stack-trace severity is **content-gated**: sensitive content → fatal at Scale; generic message
  stays serious. Content, not path, picks the row.
- A floating promise on a `critical-path` / `public-unauth` handler that can reject is
  fatal-eligible at Launch-ready+ (unhandled rejection crashes the Node process — tiers.md "no
  crash paths"). The same reject on a `background` path is its own lower row (serious/minor).
- `critical-path` vs `public-unauth`/`background` is encoded as **distinct rows**, not a bump:
  swallowed `charge_card` reads the `critical-path` row (serious at Launch-ready), the same
  swallow in a worker reads the `background` row (minor at Launch-ready).
- The "error path logs sensitive data" row is **owned by `input-data-safety`** (ownership matrix);
  it is listed here only for completeness — do NOT emit a `findings[]` row for it from this
  module; cross-reference the `input-data-safety` finding id instead.
- Every † row is capped at serious regardless of tier.

---

## 4. Calibrated examples

**Example 1 — exception internals returned to the client (this module's own finding, provable).**
```js
// routes/order.ts  (tracked)
} catch (err) {
  res.status(500).json({ error: err.stack })   // caught binding → response sink
}
```
→ **serious at Launch-ready, fatal at Scale** (content-gated: a stack trace leaks internal paths /
SQL / library versions). `provable` — keyed off the caught binding `err` reaching `res.json`.
Fix: return a generic message + a correlation id; log the detail server-side. (The Flask
`debug=True` *flag* that also leaks traces is a separate finding owned by `deploy-config` — this
row is only the explicit `res.send(err.stack)` code pattern.)

**Example 2 — `void` on a hot-path promise (false-negative trap, provable).**
```ts
app.post("/checkout", (req, res) => {
  void chargeCard(req.body)   // route handler; reject is unhandled → can crash the process
  res.send("ok")
})
```
→ **fatal at Launch-ready/Scale**, minor at Hobby. `provable`; path class = `critical-path`
(`/checkout` + `chargeCard`), so it reads the "floating promise … `critical-path`/`public-unauth`
handler that can crash" row (fatal at Launch-ready+). `void` silences the linter, not the runtime.
The same `void backgroundLog()` in a worker is path class `background` → it reads the lower
"`background` path" row (serious). `void` is never a fix.

**Example 3 — swallowed exception on a payment path (provable, `critical-path` row).**
```python
try:
    charge_card(order)
except Exception:    # broad catch
    pass             # swallowed — no log, no rethrow, no recovery
```
→ **serious at Launch-ready** (reads the "Swallowed exception — `critical-path`" row, fatal at
Scale), `provable`. Path class = `critical-path` (`charge_card`). **ONE** consolidated finding
(broad-catch + swallowed, highest severity per §F), not three. A failed charge looks like success
and no one is told. The same swallow in a worker reads the `background` row (minor at Launch-ready).
An `except Exception` that logged and returned a 500 at a request boundary would NOT be flagged.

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

**Absence-finding citation:** an absence has no offending line — use the SKILL.md sentinel form
`"<anchor>:0 — <what was absent> (searched: <scope>)"`. The **anchor** is the **app root**: each
file instantiating the server (`express()`, `createServer`, `Fastify()`, `new Koa()`,
`lambda_handler`) or mounting the React root (`createRoot`, `ReactDOM.render`, `app/layout.tsx`).
Emit **exactly one absence finding per detected app root** (a monorepo with three Express apps
lacking a converting error path → three findings, one per root) so re-runs are deterministic.

Fix wording adapts to comm level (Q5: senior → file:line + exact fix; non-technical → plain).

| Finding | Evidence example | Fix (senior) | Fix (non-technical) |
| --- | --- | --- | --- |
| Stack / internals to client | `routes/api.ts:88 — caught err.stack returned in res.json (catch e)` · confirmed | Return a generic message + log the stack server-side; never serialize the caught exception | "Don't send the raw error to users — show 'Something went wrong' and keep the details in your logs." |
| Floating promise (hot path) | `routes/checkout.ts:30 — void chargeCard() in route handler; rejection unhandled` · confirmed | `await` it (or `.catch` + handle); `void` is not a fix | "This payment runs without checking if it failed and can crash your server — add `await` so it waits and catches errors." |
| Un-awaited coroutine (Python) | `worker.py:19 — sync_orders() coroutine called without await; body never runs` · confirmed | `await sync_orders()` or `asyncio.create_task(...)` keeping a reference | "This task never actually runs — it needs `await`." |
| Optional-chaining crash | `ui/Cart.tsx:15 — (cart?.items).length throws when cart is undefined` · confirmed | Chain through: `cart?.items?.length`, or guard first | "If this data is missing the page crashes — handle the empty case." |
| Swallow-and-continue global handler | `server.ts:8 — uncaughtException handler logs but does not exit/restart` · confirmed | Log → graceful shutdown → supervisor restart; don't continue with corrupt state | "After a serious crash the server keeps running broken — let it restart cleanly instead." |
| No root Error Boundary | `src/App.tsx:0 — no Error Boundary / global-error.tsx near root (searched: src/**, app/**)` · needs-check | Wrap the tree in `react-error-boundary` or add `app/global-error.tsx` (try/catch can't catch render-phase throws) | "Add a fallback screen so one broken component doesn't blank out the whole app." |
| Swallowed exception | `jobs/sync.py:51 — except Exception: pass (no log/rethrow/recovery)` · confirmed | Log + rethrow, or recover explicitly; at a boundary, convert to a controlled failure | "Don't silently ignore errors here — at least log them so you know when this breaks." |
| Over-broad / bare except | `worker.py:12 — bare except: also catches KeyboardInterrupt/SystemExit` · confirmed | Catch a specific type, or `except Exception` only at a boundary that logs+converts; in JS, `if (!(e instanceof X)) throw e` | "Catch the specific error you expect, not everything — this hides real bugs." |
| No timeout on network call | `client.py:9 — requests.get() has no timeout (can hang forever)` · confirmed | `requests.get(url, timeout=5)`; for `fetch`, pass `AbortSignal.timeout(5000)` (fetch has no `timeout` option) | "Add a time limit to this request so the app doesn't freeze if the other server is slow." |

**Not emitted by this module** (detected here but owned elsewhere — cross-reference, never a
`findings[]` row): *error path logs sensitive data* (`req.body`/headers/exception w/ secrets) →
`input-data-safety`; *no error tracking / Sentry / central `logger.error`* → `observability` (A1).

**Honesty floor:** only `provable` findings may be `fatal`. `needs-check` rows (unresolved-callee
calls, React boundary, discarded `create_task`, wrapper-maybe timeouts, unbounded retry, resource
cleanup) are reported as "likely / couldn't verify — check X" and capped at `serious`; never a
silent hard-cap. (Debug-mode flag and source-map config are NOT this module's rows — owned by
`deploy-config`.)

---
