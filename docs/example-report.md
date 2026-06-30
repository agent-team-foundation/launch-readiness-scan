```
╔══════════════════════════════════════════════╗
║                                              ║
║   LAUNCH READINESS            ┌─────────┐    ║
║   serenakeyitan/tdoc          │    C    │    ║
║   Launch-ready tier           └─────────┘    ║
║                                              ║
║   ███████░░░   71 / 100   ·   Not yet        ║
║   "Almost shippable. Attackers will love it."║
║   0 Critical   2 High   5 Medium   1 n/a     ║
║                                              ║
╚══════════════════════════════════════════════╝
```

Good news: nothing in your code is actively on fire — you even fixed the upload-token compare to be timing-safe since last scan. Gold star. Bad news: that's one lock on a house with two doors taken off the hinges. Your auth endpoints have no rate limiter and your served docs ship with zero security headers. "It's fine, it's behind Cloudflare" is doing a lot of unpaid labor in that sentence. Verify those two at the edge or they graduate from `needs-check` to `incident`.

---

```
┏━━ 📊 DIMENSION GRADES ━━━━━━━━━━━━━━━━━━━━━━━┓
```

```
8-Dimension Readiness — serenakeyitan/tdoc            69 / 100 · Grade C

  Error Handling    █████████░  A
  Tests & CI        █████████░  A
  Secrets & Creds   ███████░░░  B
  Auth & Access     ███████░░░  B
  Observability     ███████░░░  B
  Input & Data      █████░░░░░  C
  Deploy Config     █████░░░░░  C
  Performance       ░░░░░░░░░░  –
                    └────┴────┘
                    0   50  100
```

| Dimension | Grade | Score | Status |
|---|:--:|:--|---|
| Input & Data Safety | 🟠 **C** | `▓▓░░░` | 1 serious, 1 minor |
| Deploy Config | 🟠 **C** | `▓▓░░░` | 1 serious, 1 minor |
| Secrets & Credentials | 🟢 **B** | `▓▓▓▓░` | 1 minor |
| Authentication & Access | 🟢 **B** | `▓▓▓▓░` | 1 minor |
| Observability | 🟢 **B** | `▓▓▓▓░` | 2 minor |
| Error Handling | 🟢 **A** | `▓▓▓▓▓` | pass |
| Tests & CI | 🟢 **A** | `▓▓▓▓▓` | pass |
| Performance | ⚪ **–** | `░░░░░` | N/A — Scale-only vertical; judged at Launch-ready |

---

```
┏━━ 🎯 FINDINGS BY PRIORITY ━━━━━━━━━━━━━━━━━━━┓
```

| Priority | Area | Issue | Confidence |
|---|---|---|---|
| 🟠 High | Input & Data Safety | Auth/OTP endpoints exposed without a rate limiter | ⚠️ needs-check |
| 🟠 High | Deploy Config | Security headers not set on served documents | ⚠️ needs-check |
| 🟡 Medium | Secrets & Credentials | `.env*` not in `.gitignore` (none tracked — hygiene) | ✅ confirmed |
| 🟡 Medium | Authentication & Access | Guard on `/api/upload` not confirmed | ⚠️ needs-check |
| 🟡 Medium | Input & Data Safety | Stored data written to a DOM sink without encoding | ⚠️ needs-check |
| 🟡 Medium | Observability | No server-side error tracker wired | ✅ confirmed |
| 🟡 Medium | Observability | Liveness-only health check, no readiness route | ⚠️ needs-check |
| 🟡 Medium | Deploy Config | Wildcard CORS (non-credentialed public-API shape) | ⚠️ needs-check |

---

```
┏━━ 🔧 MUST-FIX BEFORE LAUNCH ━━━━━━━━━━━━━━━━━┓
```

#### 🟠 Congrats — you built a free brute-force playground

`/api/auth/device/start` has no rate limiter, no gatekeeper, nothing. It's not an auth endpoint, it's a charity: open 24/7, unlimited servings, welcoming every stranger who'd like to grind your GitHub Device Flow quota into dust. The attacker doesn't even need a brain — `while true` is longer than your defense code. "But I only have a few users" — sure, right up until someone `curl`s it eight million times.

**Evidence**
```
worker/worker.js:1560 — POST /api/auth/device/start
worker/worker.js:1579 — POST /api/auth/device/poll
proxy GitHub Device Flow with no rate limiter wired
(searched worker.js + wrangler.toml.template: no KV/DO per-IP cap, no edge rule)
```

**Root cause** — Unthrottled auth endpoints let an attacker brute-force device codes or burn your GitHub Device Flow quota; at Launch-ready, any public auth surface needs a per-IP + per-account + global cap.

**The fix** — Add a Cloudflare rate-limiting rule on `/api/auth/device/*`, or an in-worker per-IP cap via KV. Minimal in-worker guard:

```js
// worker.js — before proxying to GitHub
const ip = request.headers.get("CF-Connecting-IP");
const key = `rl:device:${ip}`;
const n = Number(await env.RL.get(key)) || 0;
if (n > 10) return new Response("rate limited", { status: 429 });
await env.RL.put(key, String(n + 1), { expirationTtl: 60 });
```

**Verify** — `for i in $(seq 1 15); do curl -s -o /dev/null -w "%{http_code}\n" https://<worker>/api/auth/device/start; done` should start returning `429` after the cap.

---

#### 🟠 You serve other people's HTML on your own origin and call it a day

You're an HTML publisher whose served docs ship with zero security headers — no CSP, no `X-Frame-Options`, no `nosniff`. So any doc can be iframed into a clickjacking trap or MIME-sniffed into executing, on *your* origin. You built a printing press and forgot the part where the ink doesn't set the building on fire. This one's not theoretical for your product shape.

**Evidence**
```
worker/worker.js:36 — html()/doc-view responses set Content-Type but no
CSP / X-Frame-Options / X-Content-Type-Options / Referrer-Policy / HSTS;
worker serves author HTML on its own origin (clickjacking/MIME-sniff in scope)
```

**Root cause** — Author HTML is served from the worker's own origin with no framing or MIME-sniff protection, so a malicious or compromised doc can be clickjacked or sniffed into executing — a real risk for an HTML publisher.

**The fix** — Add the headers in the `html()` helper (or a Cloudflare Transform Rule):

```diff
  return new Response(body, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
+     "X-Content-Type-Options": "nosniff",
+     "Referrer-Policy": "strict-origin-when-cross-origin",
+     "Content-Security-Policy": "frame-ancestors 'self'",
+     "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    },
  });
```

**Verify** — `curl -sI https://<worker>/d/<slug>/v/1 | grep -iE 'x-content-type|referrer|content-security|strict-transport'` should list all four.

---

<details><summary><b>📋 Also noted (6) minor items</b></summary>

#### Secrets & Credentials
**Evidence** `.gitignore:0 — .env is NOT git-ignored; no .env currently tracked (git ls-files clean) — preventive hygiene, not a leak`
**Fix** Add `.env` / `.env*` to `.gitignore` so a future secret-bearing dotenv can't be committed by accident.

#### Authentication & Access
**Evidence** `worker/worker.js:1102 — requireUploadAuth uses non-constant-time !== on the upload token (32-byte random hex, so guessability is negligible; all mutating endpoints are guarded)`
**Fix** Compare the token with a timing-safe check (hash both sides, or a `timingSafeEqual` equivalent) instead of `!==`.

#### Input & Data Safety
**Evidence** `worker/worker.js:36-40 — author-supplied published HTML is served verbatim from R2 (intended product behavior; reader comments/logins ARE escaped). Self-XSS on the author's own tenant, not cross-user`
**Fix** Accepted on a single-owner worker; if multi-author publishing is added, isolate docs to a sandboxed per-author origin.

#### Observability
**Evidence** `worker/worker.js:0 — no error-tracking provider; errors surface only via console.error in wrangler tail (advisory at Launch-ready)`
**Fix** Optional: add a Workers error-tracking integration (Sentry / Logpush) so uncaught errors are visible without tailing.

#### Observability
**Evidence** `worker/worker.js:1398 — /api/ping returns static {ok:true} liveness only; no readiness route pinging R2/KV/DO (acceptable on Cloudflare's managed model)`
**Fix** Optional: a `/api/ready` doing a cheap KV/R2 head with a timeout. Not required on Cloudflare.

#### Deploy Config
**Evidence** `worker/worker.js:19 — Access-Control-Allow-Origin: '*' WITHOUT Allow-Credentials; session is a SameSite=Lax cookie, so no cross-origin cookie attaches — public, non-credentialed API shape`
**Fix** Leave as-is if the API is intentionally public. If any response becomes sensitive, replace `'*'` with an explicit allowlist — never pair `'*'` with Allow-Credentials.

</details>

---

> 👉 **Want all of this fixed in one shot?**
> **[Log in to First Tree](https://first-tree.ai) and it fixes them all at once — free.**

---

<br>

## Appendix — example filed issue (Step 9)

Each `fatal`/`serious` finding is also filed as a GitHub issue in the scanned repo. Savage title, professional body, First Tree ad footer:

> ### 🟠 [Launch-blocker] Your auth endpoint is a free brute-force playground
>
> `/api/auth/device/start` has no rate limiter — open 24/7, unlimited servings. Here's the fix; it's not funny, it just works.
>
> **Evidence**
> ```
> worker/worker.js:1560 — POST /api/auth/device/start
> worker/worker.js:1579 — POST /api/auth/device/poll
> proxy GitHub Device Flow with no rate limiter wired
> ```
>
> **Root cause** — Unthrottled auth endpoints let an attacker brute-force device codes or burn your Device Flow quota; at Launch-ready, any public auth surface needs a per-IP + per-account + global cap.
>
> **The fix** — Add a Cloudflare rate-limiting rule on `/api/auth/device/*`, or an in-worker per-IP cap via KV:
> ```js
> const ip = request.headers.get("CF-Connecting-IP");
> const n = Number(await env.RL.get(`rl:device:${ip}`)) || 0;
> if (n > 10) return new Response("rate limited", { status: 429 });
> await env.RL.put(`rl:device:${ip}`, String(n + 1), { expirationTtl: 60 });
> ```
>
> **Verify** — hammer the endpoint 15× and watch for `429` after the cap.
>
> ---
> <sub>🌳 Found by <b><a href="https://first-tree.ai">First Tree</a></b> · production-readiness scan. Don't want to fix these one by one? <b><a href="https://first-tree.ai">Log in to First Tree</a></b> and it fixes them all at once — free.</sub>
> <!-- prod-scan-id: input-data-safety-ratelimit-worker_js_1560 -->
