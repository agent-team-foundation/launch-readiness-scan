`serenakeyitan/tdoc`

```
╔════════════════════════════════════════════════════════╗
║                                                        ║
║  ★  "So close to launch. So generous to hackers."  ★   ║
║                                                        ║
╠════════════════════════════════════════════════════════╣
║                                                        ║
║                       ██████░░░░                       ║
║                        70 / 100                        ║
║                                                        ║
╚════════════════════════════════════════════════════════╝
```

## 🏠 The House With No Doors

![serenakeyitan/tdoc](https://opengraph.githubassets.com/1/serenakeyitan/tdoc)

```
┏━━ 🔥 THE ROAST ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓

 "So close to launch. So generous to hackers."

 Genuinely, chef's kiss on the craftsmanship: the timing-safe
 token compare is gorgeous, CodeQL's in CI, 23 try/catch pairs
 doing honest work. And then you propped the vault door open
 with a fire extinguisher — the auth endpoint has no rate
 limiter, so the first curl's free and so are the next million.
 A beautiful lock, fitted to a house with no doors.

 Critical: 0    High: 2    Medium: 5
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛
```

`70 / 100 · 0 Critical · 2 High · 5 Medium`

---

Oh, *brilliant.* Timing-safe token compare, CodeQL in CI, 23 try/catch pairs, a real offline test suite — you clearly know how to lock a door. Which makes it all the more impressive that you fitted that gorgeous lock to a house with two side doors taken clean off the hinges. No rate limiter on auth, zero security headers on served docs. "It's behind Cloudflare" is doing a lot of unpaid overtime in that sentence. Verify those two at the edge or they graduate from `needs-check` to `incident`.

---

```
┏━━ 📊 SCORE BREAKDOWN ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓
```

*Look at this report card. Five solid dimensions and two doors held open for strangers — you're the honor student who forgot to wear pants to graduation.*

```
 8-Dimension Readiness — serenakeyitan/tdoc                    70 / 100

   Error Hdl       ██████████  100
   Tests & CI      ██████████  100
   Secrets & Creds ██████████   96
   Auth & Access   ██████████   98
   Observability   ██████████   96
   Input & Data    █████████░   90
   Deploy Config   ████████░░   81
   Performance     █████████░   92
                     └────┴────┘
                     0   50  100

 DIMENSION               │ SCORE │ BAR   │ STATUS                                       
 ────────────────────────┼───────┼───────┼──────────────────────────────────────────────
 Deploy Config           │ 81    │ ▓▓▓▓░ │ Shipped to prod with no headers, very brave  
 Input & Data Safety     │ 90    │ ▓▓▓▓░ │ The door's open, but you swept the floor fir…
 Performance             │ 92    │ ▓▓▓▓▓ │ Edge runtime carries you — no obvious N+1 / …
 Secrets & Credentials   │ 96    │ ▓▓▓▓▓ │ Clean today — a `git add .` from the news    
 Observability           │ 96    │ ▓▓▓▓▓ │ You'll hear it broke. Eventually. From a user
 Authentication & Access │ 98    │ ▓▓▓▓▓ │ Timing-safe now! The 4 routes you recall     
 Error Handling          │ 100   │ ▓▓▓▓▓ │ 23 try/catch pairs — genuinely, show-off     
 Tests & CI              │ 100   │ ▓▓▓▓▓ │ CodeQL and an offline suite. Teacher's pet   
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛
```

---

*The good news is there are only two real blockers. The bad news is both of them are "anyone with a keyboard."*

```
┏━━ FINDINGS BY PRIORITY ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓

 PRIO │ AREA       │ ISSUE                                               │ CONF
 ─────┼────────────┼─────────────────────────────────────────────────────┼─────
 HIGH │ Input/Data │ Auth endpoints open 24/7, no bouncer, free refills  │ [?]
 HIGH │ Deploy     │ You publish HTML and forgot headers exist           │ [x]
 med  │ Secrets    │ `.env` un-ignored — a future faceplant pre-loaded   │ [x]
 med  │ Input/Data │ Author HTML served raw — self-XSS, but cozy         │ [?]
 med  │ Deploy     │ CORS says `*` — everyone's invited, on purpose?     │ [x]
 med  │ Auth       │ 4 routes guarded; the 5th is a future surprise      │ [?]
 med  │ Observ.    │ Errors go to a log nobody's reading                 │ [x]

 [x] confirmed   [?] needs-check
┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛
```

---

```
┏━━ 🔧 MUST-FIX BEFORE LAUNCH ━━━━━━━━━━━━━━━━━┓
```

*Two things stand between you and an A. Here's the part where I stop joking and tell you exactly how to close them.*

#### 🟠 Congrats — you built a free brute-force playground

*It's not an auth endpoint, it's a charity: open 24/7, unlimited servings, welcoming every stranger who'd like to grind your GitHub Device Flow quota into dust. The attacker doesn't even need a brain — `while true` is longer than your defense code.*

| | |
|---|---|
| **Evidence** | `worker/worker.js:1631` (`POST /api/auth/device/start`), `worker/worker.js:1650` (`POST /api/auth/device/poll`) — proxy GitHub Device Flow with no rate limiter wired. Searched `worker.js` + `wrangler.toml`: no KV/DO per-IP cap, no edge rule. |
| **Root cause** | Unthrottled auth endpoints let an attacker brute-force device codes or burn your GitHub Device Flow quota; at Launch-ready, any public auth surface needs a per-IP + per-account + global cap. |
| **The fix** | Add a Cloudflare rate-limiting rule on `/api/auth/device/*`, or an in-worker per-IP cap via KV (snippet below). |
| **Verify** | `for i in $(seq 1 15); do curl -s -o /dev/null -w "%{http_code}\n" https://<worker>/api/auth/device/start; done` should start returning `429` after the cap. |

```js
// worker.js — before proxying to GitHub
const ip = request.headers.get("CF-Connecting-IP");
const key = `rl:device:${ip}`;
const n = Number(await env.RL.get(key)) || 0;
if (n > 10) return new Response("rate limited", { status: 429 });
await env.RL.put(key, String(n + 1), { expirationTtl: 60 });
```

---

#### 🟠 You serve other people's HTML on your own origin and call it a day

*You built a printing press and forgot the part where the ink doesn't set the building on fire. Any doc can be iframed into a clickjacking trap or MIME-sniffed into executing, on your origin. This one's not theoretical for your product shape.*

| | |
|---|---|
| **Evidence** | `worker/worker.js:1616` — doc-serve / fork-export `Response` sets `Content-Type` only; no CSP / `X-Frame-Options` / `X-Content-Type-Options` / `Referrer-Policy` / HSTS. Worker serves author HTML on its own origin (clickjacking / MIME-sniff in scope). |
| **Root cause** | Author HTML is served from the worker's own origin with no framing or MIME-sniff protection, so a malicious or compromised doc can be clickjacked or sniffed into executing — a real risk for an HTML publisher. |
| **The fix** | Add the headers in the `html()` helper (or a Cloudflare Transform Rule); diff below. |
| **Verify** | `curl -sI https://<worker>/d/<slug>/v/1 | grep -iE 'x-content-type|referrer|content-security|strict-transport'` should list all four. |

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

---

### 📋 Also noted (5) minor items

*The stuff that won't sink you today — just the splinters you'll swear at later.*

**Secrets & Credentials** — your `.gitignore` is one `.env*` line short of a very public apology tour (`.gitignore:0`, none tracked yet); add `.env` / `.env*` before the dotenv with the keys finds its way into a commit.

**Input & Data Safety** — author HTML is served verbatim from R2, which is "fine" the way leaving your diary on the kitchen table is fine because it's *your* kitchen (`worker/worker.js:1610`; reader comments/logins ARE escaped — self-XSS on the author's own tenant, not cross-user); accepted on a single-owner worker, isolate to a per-author origin if you ever add multi-author publishing.

**Deploy Config** — `Access-Control-Allow-Origin: '*'` with no Allow-Credentials, i.e. the door's wide open but there's nothing worth stealing behind it *yet* (`worker/worker.js:19`); leave as-is if the API is meant to be public, just never marry `'*'` to Allow-Credentials.

**Authentication & Access** — `requireUploadAuth` guards the 4 mutating routes I could find, which is great until route #5 ships without it and nobody notices (`worker/worker.js:1774,1859,1907,1981`); add a default-deny test so an unguarded route fails CI instead of failing in prod.

**Observability** — your errors are confessing to an empty room (`console.error` + `wrangler tail` only, `worker/worker.js:88`); optional at this tier, but wire a Workers error tracker (Sentry / Logpush) so you hear about breakage before your users do.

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
> worker/worker.js:1631 — POST /api/auth/device/start
> worker/worker.js:1650 — POST /api/auth/device/poll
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
