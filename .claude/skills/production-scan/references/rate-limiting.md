# Rate limiting & abuse prevention (`key: rate-limiting`)

Reference module for the `rate-limiting` vertical. Five sections in the `_TEMPLATE.md` order. Honesty
rule (`docs/DESIGN.md` §"Statically provable vs. inferred"): a rate limit is a *control that spans the
repo AND the edge/platform*, so most findings here are **`needs-check` (capped at `serious`)** — the
limiter may live in Cloudflare/Vercel/nginx config outside the repo. The one thing a static read
**can** confirm is a limiter that is *present but bypassable* (counter trusted from the client) or a
limiter counter stored in a **world-writable datastore** — those are `provable` and may reach `fatal`.

Evidence string is the pinned schema verbatim: `"<path>:<line> — <one-line description>"` plus a
`confidence: confirmed | needs-check` flag. Output target: finding rows that consolidate into the mapped **display dimension** in `scan-report.json` `dimensions[]` (SKILL.md Step 2.4 closed table).

**This is the #1 vibe-coded miss.** AI assistants scaffold auth/OTP/AI-proxy/signup handlers and
almost never wire a limiter — the tdoc case (a GitHub Device Flow proxy with **zero** throttle) is the
archetype. Be exhaustive about *which* endpoints need it and *why*; a single unthrottled auth or
LLM/SMS endpoint is a launch blocker, not a nice-to-have.

**Ownership (SKILL.md Step 4 matrix — this module is the canonical owner of the "no / bypassable rate
limit" fact).**
- This vertical **owns and emits** every rate-limit finding: an endpoint with no limiter, a limiter
  that is bypassable, a limiter on the wrong endpoints, an edge-only rule where an in-app cap is
  needed. `input-data-safety`'s old E-series (E1 auth, E2 OTP/payment, E3 general-read) **defers to
  this module** — it may mention rate limiting in prose but **must NOT emit a `findings[]` row**; it
  cross-references this module's finding `id` (`rate-limiting-<check>-<anchor>`). Exactly one module
  emits the rate-limit verdict per endpoint.
- **One row per endpoint (precedence — never two R rows for the same endpoint).** If a limiter is
  PRESENT but defective, emit only the most severe applicable defect row, in this order:
  **R5 > R8 > R6 > R7**. If NO limiter covers the endpoint, emit exactly one absence row by endpoint
  class: **R2 > R1 > R3 > R4** (an OTP/verification send is R2, not R1+R2 — the money-send class
  wins). When a repo-visible edge rule exists but the in-app per-account cap is missing, emit **R9
  instead of** an absence row. **R10 fires only when no other R row fired for that endpoint** — it is
  the fallback, never an addition. Different endpoints each get their own row as normal.
- **Boundary with `auth`:** `auth` owns *whether an endpoint is authenticated at all* (B1 unguarded
  handler). This module owns *whether a reachable endpoint can be hammered* — the two stack: an
  endpoint can be correctly authenticated (auth passes) and still be brute-forceable/cost-bombable
  (this fires). Login is the canonical case: it is public **by design** (auth B2 allowlists it) yet is
  the #1 rate-limit target. Do not suppress a rate-limit finding because auth cleared the route.
- **Boundary with `secrets` / cost:** the *money* consequence of an unthrottled LLM/SMS endpoint
  (budget drain, toll fraud) is described **here** in prose; a hardcoded API key that *enables* the
  spend is `secrets`' fact — cross-reference, don't re-emit.
- **Boundary with `deploy-config`:** an edge rule (Cloudflare/Vercel firewall) is *evidence of a
  limiter* this module reads to exonerate/needs-check a route; `deploy-config` owns generic prod/dev
  config split, not the rate-limit verdict.

**Schema is closed (SKILL.md Step 7).** A `findings[]` object has exactly
`id / severity / confidence / evidence / rule / fix` — nothing else. Pattern tags (`provable` /
`needs-check`) are **not** emitted fields: `provable` → `confidence: confirmed`, `needs-check` →
`confidence: needs-check`. No `status`, no separate "explanation" field — fold rationale into
`evidence` / `fix`.

---

## 1. Applies when

Applies when the repo exposes **at least one reachable endpoint in an abuse-prone class** (§2), used
in non-dead code. Rate limiting is an *absence check keyed on the sensitive endpoint* — the gate is
"does a high-risk endpoint exist", NOT "is a limiter library imported". A signal counts only if the
handler is **imported AND reachable** from a deployable entrypoint (see the reachability rule), not
merely present in a fixture/example/test.

**Trigger signals — any one reachable endpoint in these classes makes the vertical apply:**
- **Auth / account:** login, register/signup, password-reset (request + confirm), OTP/magic-link
  request & verify, email-verification resend, **device-flow / device-code** start & poll (the tdoc
  case), token refresh, 2FA verify, session/impersonation.
- **Money-adjacent send:** SMS/voice send (Twilio etc.), email send, push, any "resend code".
- **LLM / AI / expensive compute:** any handler that calls OpenAI/Anthropic/Bedrock/etc., embeddings,
  image/video generation, transcription, a job/queue enqueue, file upload → resize/convert/parse,
  PDF/CSV ingestion, report generation, search over a large index.
- **Expensive / unbounded DB ops:** full-text search, aggregation/report endpoints, export/download-all,
  bulk import, anything doing an unbounded scan on a public route.
- **Any public unauthenticated POST/PUT/PATCH/DELETE** — contact forms, waitlist, comment/review
  create, vote, invite, coupon-check, referral. A public write with no cap is a spam/DoS surface.
- **Webhook-shaped ingest** receiving external input at scale (even signature-verified — signature
  ≠ volume cap).

**Reachability ("imported AND reachable"):** *entrypoints* = deployable application paths (route
handlers, server entry, serverless/edge functions, cloud functions), EXCLUDING `fixtures/`,
`examples/`, `*.test.*`, `__tests__/`, generated files, and code unreachable from any entrypoint. A
handler behind a dynamic import / build-flag branch whose reachability can't be resolved → treat as
reachable → the vertical **applies**, finding `needs-check`. A handler only in excluded scope must NOT
upgrade the tier.

**N/A wording (emit verbatim when no abuse-prone endpoint is reachable):**
> `N/A — No abuse-prone endpoint detected (no auth/OTP/send, LLM/expensive-compute, or public unauthenticated write reachable from an entrypoint); rate limiting & abuse prevention not applicable.`

A purely static frontend, or a backend whose only routes are cheap authenticated reads protected
upstream, skips this module. **But if an auth, OTP/send, or LLM endpoint IS reachable, this module
MUST produce a finding** — either a limiter it confirmed on the route (exonerate) or an absence/bypass
finding. Never return zero findings for a repo with an unthrottleable auth/LLM/send surface.

## 2. What to look for

Each pattern is `provable` (confirmable from a static read → may reach `fatal`) or `needs-check`
(the limiter may live at the edge / in platform config outside the repo → capped at `serious`). The
positive signal is **a reachable abuse-prone endpoint with no limiter dominating it**, OR **a limiter
that a client can defeat**. Search method given so the run is mechanical.

**How to decide "a limiter covers this route" (the core judgement).** A limiter counts only when a
*server-authoritative* counter, keyed on something the client cannot freely rotate, **rejects (429 /
throttle) before the expensive work runs**, on the specific route. Walk it:
1. **Is there a limiter at all** — in-repo lib, middleware, or a repo-committed edge rule? (R-neg list
   below.) None found anywhere → **absence** finding (R1/R2/R3 by endpoint class).
2. **Does it dominate THIS route** — mounted globally / on this router / in this handler, and *before*
   the sink (not after the DB write / the LLM call / the SMS send)? Limiter exists but not on this
   route, or ordered after the work → still an absence finding for that route.
3. **Is the key trustworthy** — see R5 (client-supplied counter) and R6 (spoofable IP key).
4. **Is the store durable/shared** — see R7 (per-process in-memory on a serverless/multi-instance
   deploy resets every cold start).

### R. Rate-limit checks

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| R1 | **Auth/account endpoint** (login, signup, password-reset, OTP request/verify, magic-link, **device-flow start/poll**, token refresh, 2FA) reachable, **no limiter dominating it** in repo OR repo-committed edge config | `needs-check` *(high-confidence headline serious — self-rolled auth + no limiter is near-confirmable)* | Enumerate auth-class handlers (path/handler-name match on `login\|signin\|sign-in\|register\|signup\|sign-up\|reset\|forgot\|otp\|verify\|magic\|device\b\|device.?code\|refresh\|2fa\|mfa`, + framework entrypoints below). For each, search handler body, its router, and global middleware for a limiter (R-neg list); search the repo for an edge rule file. None → fire, anchored to the handler. |
| R2 | **Money-adjacent send** (SMS/voice/email/push send, "resend code") reachable, no **per-IP AND per-account AND global** cap | `needs-check` *(headline serious — this is a money event)* | Match send sinks (`twilio`, `messages.create`, `sendgrid`, `ses.send`, `nodemailer`, `resend.emails.send`, `sms`, `sendVerification`) on a reachable route. Fire unless all three cap dimensions are present; the fix must name all three (per-IP defeats one attacker, per-account defeats targeted victim-billing, global caps the blast radius / your bill). |
| R3 | **LLM / expensive-compute** endpoint (OpenAI/Anthropic/etc. call, image/video gen, embeddings, transcription, upload→convert, heavy aggregation/export) reachable, **no request limiter** | `needs-check` *(headline serious — budget-drain / DoS)* | Match provider SDK calls (`openai`, `anthropic`, `@ai-sdk`, `bedrock`, `replicate`, `fal`, `cohere`) or heavy-compute sinks on a reachable route; confirm no limiter. One `while(true)` drains the monthly budget. (Missing per-user/global **spend accounting** is `ai-integration` C1/C2's fact — cross-reference, don't re-emit.) |
| R4 | **Public unauthenticated write** (POST/PUT/PATCH/DELETE not auth-guarded, not allowlisted) reachable, no limiter | `needs-check` | From auth's endpoint extraction: a mutating handler with no guard (auth B1/B2) AND no limiter → spam/DoS surface. If auth already fires B1 (no guard at all), this adds the *volume* angle; cite auth's `id`. |
| R5 | **Limiter present but the counter is client-supplied** (count/attempt/quota read from `req.body`/`req.query`/a header/`localStorage`/a client cookie, or the limit decision made in client JS) — never trust the client | `provable` | Grep for a limit decision keyed on request-body/query/header/cookie fields (`req.body.count`, `req.headers['x-attempt']`, `attemptsRemaining` from the client) or a rate-gate that lives only in frontend code (`if (attempts > 5)` in a `.tsx`/client file with no server mirror). A bypassable limiter is **worse than none** — it reads as protected. This is a fully static, confirmable defeat → may be fatal. |
| R6 | **Limiter keyed on a spoofable identifier** — `X-Forwarded-For` / `X-Real-IP` used as the key with no trusted-proxy config, so the attacker sets a fresh key per request | `provable` *(when the key is read raw from the untrusted header on a route with no trusted-proxy allowlist)* | Grep the limiter key expression for `x-forwarded-for` / `x-real-ip` / `req.ip` where the framework's `trust proxy` / trusted-proxy list is not set. Rotating the header rotates the bucket → the limiter is a no-op. Confirmable from the code → provable; if trusted-proxy config might live at the edge, `needs-check`. |
| R7 | **Limiter counter in a per-process in-memory store on a serverless / multi-instance deploy** (resets every cold start, not shared across instances) | `needs-check` | An in-memory `Map`/object/`express-rate-limit` default store used as the limiter, AND deploy signals of serverless/multi-instance (`vercel`, `netlify`, `app/api` on Vercel, Lambda, multiple replicas). Effective limit ≈ per-cold-start → near-uncapped under scale-out. "Works locally, not in prod." |
| R8 | **Rate-limit counters stored in a world-writable datastore** (a Supabase **public** table / a client-writable Firestore doc the user can reset via the REST/SDK API) | `provable` *(when the datastore rule is also proven open — else needs-check)* | If the counter table/collection is the same open datastore auth flags (RLS off / additive `allow ... : if true`), the user resets their own counter via PostgREST/SDK. Confirmable only when auth has proven the datastore open on that object; otherwise `needs-check` and cross-reference. Fix: move counters to a private schema / Upstash / server-only store. |
| R9 | **Edge/CDN rule exists but the sensitive op needs an in-app cap** (an edge rate rule caps requests/min site-wide, but a *per-account* auth/OTP cap can only be enforced in-app where the identity is known) | `needs-check` | Repo has an edge rule (R-neg) yet an auth/OTP/send endpoint has no in-app per-account cap. Edge per-IP throttling does NOT stop targeted per-victim OTP-bombing or credential-stuffing across rotating IPs. "Edge caps volume; add a per-account cap in-app." |
| R10 | **Endpoint class reachable, limiter purely off-repo** (auth/OTP/LLM route exists, no limiter anywhere in repo, but the platform *could* enforce one at the edge outside the repo) | `needs-check` | The honest fallback when nothing in the repo confirms or denies a limiter. Use the out-of-repo sentinel anchor (§5). Never a silent pass — the report must say the single most important thing to verify is the limiter on these routes. |

**R-neg (a limiter this route can actually rely on — exonerate / stop the absence finding):**
- **In-repo lib on the route:** `express-rate-limit` / `rate-limiter-flexible` mounted on the router
  or handler; `@upstash/ratelimit` + `@upstash/redis` `.limit(key)` returning `success` gating the
  work; `slowapi` (`@limiter.limit`) on the FastAPI route; Django `ratelimit` / DRF throttle classes;
  Rails `Rack::Attack`; NestJS `@Throttle`/`ThrottlerGuard`; Hono/`hono-rate-limiter`;
  Cloudflare Workers KV/Durable-Object per-IP counter in the worker.
- **Repo-committed edge rule:** a Cloudflare rate-limiting rule / WAF in `wrangler.toml` or a committed
  ruleset; a Vercel firewall / `vercel.json` rule; an nginx `limit_req` / API-gateway (Kong/Apigee)
  config in the repo; AWS WAF rate rule in IaC (Terraform/CDK/SAM).
- Exonerate **only** when the limiter (a) dominates the specific route, (b) runs before the expensive
  sink, (c) is keyed on a server-trusted identifier (not R5/R6), and (d) uses a durable/shared store on
  a multi-instance deploy (not R7). A limiter present *somewhere* that fails any of these → still fire
  the relevant R-row for the uncovered route.

**Endpoint extraction (shared with auth's extractors).** Beyond directory globs (`**/api/**`,
`**/routes/**`), add framework-specific extractors for Next.js route handlers & server actions
(`"use server"`), tRPC procedures, GraphQL resolvers/mutations, WebSocket message handlers, serverless
/ edge functions, and cloud functions — rooted at deployable entrypoints. A device-flow **poll**
endpoint is often a bare loop target with no obvious "auth" name; match the OAuth device-code shape
(`device_code`, `/device/token`, `interval`, `authorization_pending`) explicitly.

## 3. Per-tier severity table

Cells = `fatal | serious | minor | N-A`. Only `confirmed` (`provable`) rows can be `fatal`; every
`needs-check` row is capped at `serious` at all tiers.

| Finding | Hobby / Demo | Launch-ready | Scale / Commercial | Confidence |
| --- | --- | --- | --- | --- |
| R1 Auth/account endpoint, no limiter (login/signup/reset/OTP/**device-flow**/2FA) | minor | **serious** | **serious** | needs-check |
| R2 Money-adjacent send (SMS/email/push), no per-IP+per-account+global cap (toll-fraud) | minor | **serious** | **serious** | needs-check |
| R3 LLM / expensive-compute endpoint, no request limiter (budget-drain / DoS; spend caps → ai-integration C) | minor | **serious** | **serious** | needs-check |
| R4 Public unauthenticated write, no limiter (spam / DoS) | N-A | minor | serious | needs-check |
| R5 Limiter present but counter is client-supplied (trivially bypassable — worse than none) | serious | **fatal** | **fatal** | confirmed |
| R6 Limiter keyed on spoofable `X-Forwarded-For` / raw IP, no trusted-proxy (limiter is a no-op) | minor | **serious** | **serious** | confirmed (raw header, no proxy cfg) / needs-check (proxy cfg may be at edge) |
| R7 Limiter counter in per-process in-memory store on serverless/multi-instance (resets, not shared) | minor | serious | serious | needs-check |
| R8 Rate-limit counters in a world-writable datastore (user resets own counter) | serious | **fatal** *(when datastore proven open)* | **fatal** *(when datastore proven open)* | confirmed (open proven) / needs-check |
| R9 Edge rule exists, but per-account in-app cap missing on auth/OTP | minor | serious | serious | needs-check |
| R10 Abuse-prone endpoint reachable, limiter purely off-repo (unverifiable) | minor | serious | serious | needs-check |

Notes:
- **This module owns the rate-limit verdict** (SKILL.md matrix). `input-data-safety`'s legacy
  E1/E2/E3 defer here and emit no row; if you inherit an older report, collapse those into R1/R2/R3.
- **Only `provable` rows (R5, R6-raw-header, R8-proven-open) may reach `fatal`.** All absence checks
  (R1–R4, R7, R9, R10) are `needs-check`, **capped at serious**, reported as "likely / couldn't verify
  — check the edge/platform", never a silent hard-cap. This is the honesty rule: a static read cannot
  see a Cloudflare rule, so it cannot *prove* a route is unthrottled — but it CAN prove a client-fed
  counter is a fake.
- **R1/R2/R3 are the high-confidence headline serious cases.** A self-rolled login/OTP/LLM handler
  with no limiter *anywhere in the repo and no committed edge config* is as close to confirmable as an
  absence gets — lead the report with it. It stays a `needs-check` (the edge could save you) but it is
  the headline blocker at Launch-ready+, not a footnote.
- **Hobby downgrade, detect-overrides-calibration upgrade.** At Hobby (<10 users, no real data) an
  absence is `minor` — there's no one to attack yet. It upgrades the instant real user data, money, or
  a public deploy is detected: an auth endpoint over a `users`/`password` table, or an LLM/SMS/payment
  call (a live cost surface), forces at least Launch-ready even if the user said "hobby". A
  cost-bearing endpoint (LLM/SMS spend) is a money event → treat as Launch-ready+ regardless of the
  stated tier.
- **R5 is fatal at Launch-ready+ at every stakes level** — a client-controlled limit is a *confirmed*
  security theatre: it reads as protection in review and does nothing in prod. It is worse than an
  honest absence.

**Needs-check-dominated runs (the normal case for this module):** rate limiting is *mostly*
`needs-check`, so a run will often have no `fatal` and several `needs-check` on core auth/OTP/LLM
routes. The verdict still caps at "Not yet" (correct), but the report MUST lead with the unverifiable
surface as the top blocker: *"I can't confirm your login / OTP / AI endpoints are rate limited — with
no limiter in the repo and no committed edge rule, this is the single most important thing to verify
before launch."* Never let it read as a reassuring "probably fine, go check a dashboard."

## 4. Calibrated examples (2–3)

**Example 1 — the tdoc case: device-flow proxy, zero throttle (R1).** Launch-ready.
```ts
// app/api/auth/device/start/route.ts
export async function POST() {
  const r = await fetch("https://github.com/login/device/code", {   // no limiter, no key gate
    method: "POST", body: new URLSearchParams({ client_id: CLIENT_ID }) });
  return Response.json(await r.json());
}
// (no express-rate-limit / @upstash/ratelimit / slowapi anywhere; no wrangler/vercel edge rule committed)
```
→ **serious** at Launch-ready/Scale (minor at true Hobby) · `needs-check` (headline). A public POST
that mints GitHub Device Flow codes with no per-IP cap and no committed edge rule — one `while(true)`
grinds your app's Device Flow quota to dust and locks out real users. It stays `needs-check` because a
Cloudflare rule *could* exist off-repo, but with nothing in the repo it is the top launch blocker.
Fix names an in-worker KV per-IP cap **and** a Cloudflare rate rule.

**Example 2 — client-supplied counter (R5): the fake limiter.** Launch-ready.
```ts
// app/api/otp/verify/route.ts
export async function POST(req: Request) {
  const { code, attemptsRemaining } = await req.json();   // ← attemptsRemaining comes from the CLIENT
  if (attemptsRemaining <= 0) return new Response("Too many", { status: 429 });  // trivially bypassed
  return verify(code);
}
```
→ **fatal** at Launch-ready/Scale · `confirmed` (R5). The "limit" is a number in the request body — the
attacker just sends `attemptsRemaining: 999` forever and brute-forces the OTP. This is *confirmable*
statically (the counter's provenance is the client) and is **worse than no limiter**, because it looks
protected in review. The counter must be server-authoritative (Redis/Upstash keyed on account+IP),
decremented server-side, never read from the request.

**Example 3 — limiter present, exonerated (R-neg).** Not a finding.
```ts
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
const rl = new Ratelimit({ redis: Redis.fromEnv(), limiter: Ratelimit.slidingWindow(5, "1 m") });
export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for") ?? "anon";   // Vercel sets XFF from a trusted proxy
  const { success } = await rl.limit(`login:${ip}`);          // server-authoritative, durable (Redis)
  if (!success) return new Response("Too many requests", { status: 429 });  // rejects before the work
  return login(await req.json());
}
```
→ **not a finding** (R-neg). Server-authoritative counter, durable shared store (Upstash, survives
cold starts → not R7), rejects before the sink, on the route. (On a *non*-Vercel deploy with no
trusted-proxy config, the raw `x-forwarded-for` key would demote this to **R6** — verify the proxy is
trusted. And a login limiter still wants a **per-account** key too, not IP-only — R9.)

## 5. Evidence + fix

Evidence uses the pinned shape verbatim: `"<path>:<line> — <one-line description>"` + the `confidence`
flag. **Absence-of-a-limiter has no offending line** — anchor to the *endpoint being protected*, not
to a limiter that isn't there, and put the absence + the searched scope in the description. One anchor
per route so re-runs are deterministic.

**Deterministic `id` + canonical `rule` (SKILL.md Step 4).** `id =
"rate-limiting-<check>-<normalized-anchor>"` (anchor = evidence `path:line`, non-alphanumerics → `_`,
e.g. `rate-limiting-r1-app_api_auth_device_start_route_ts_3`, `rate-limiting-r10-repo_0`). The `rule`
is the exact canonical one-liner for the finding type — same type ⇒ byte-identical `rule` across runs:

| check | `rule` (canonical one-liner) |
| --- | --- |
| R1 | `Never expose an auth/account endpoint without a rate limiter (per-IP + per-account)` |
| R2 | `Never expose an SMS/email/push send without per-IP + per-account + global caps (toll-fraud)` |
| R3 | `Never expose an LLM/expensive-compute endpoint without a rate limiter` |
| R4 | `Never expose a public unauthenticated write without a rate limiter` |
| R5 | `Never trust a client-supplied count/limit — the rate-limit counter must be server-authoritative` |
| R6 | `Never key a rate limiter on a spoofable header without a trusted-proxy allowlist` |
| R7 | `Never store rate-limit counters in a per-process in-memory store on a serverless/multi-instance deploy` |
| R8 | `Never store rate-limit counters in a client-writable datastore — the user resets their own counter` |
| R9 | `Edge per-IP throttling is not a per-account cap — add an in-app per-account limit on auth/OTP` |
| R10 | `Verify a rate limiter covers auth/OTP/LLM routes (repo shows none; may be at the edge)` |

**Absence / out-of-repo evidence uses a deterministic sentinel, never pathless free text:**
- a missing in-repo limiter anchored to the protected handler: cite that handler's `path:line` with
  the absence + searched scope in the description (R1/R2/R3 examples below).
- a fact verifiable only off-repo (an edge limiter that *could* exist, R10): `repo:0 — out-of-repo
  verification required: <what to check>`. One sentinel per anchor so re-runs match.

Evidence examples:
- `app/api/auth/device/start/route.ts:3 — POST device-flow start has no rate limiter (searched: handler, router, global middleware, wrangler/vercel edge config); one while(true) drains the Device Flow quota` · needs-check
- `app/api/otp/verify/route.ts:2 — OTP verify limit read from req.json().attemptsRemaining (client-supplied counter, trivially bypassed)` · confirmed
- `api/sms/send.ts:8 — Twilio messages.create with no per-IP/per-account/global cap (SMS toll-fraud surface)` · needs-check
- `app/api/chat/route.ts:5 — openai.chat.completions.create on a public route, no request limiter (budget drain; spend accounting → ai-integration C1)` · needs-check
- `lib/limit.ts:4 — limiter keyed on raw x-forwarded-for with no trusted-proxy config (attacker rotates the header)` · confirmed
- `repo:0 — out-of-repo verification required: rate limit on auth/OTP/LLM routes (Cloudflare/Vercel edge)` · needs-check

**Fix (one line, at the user's communication level from Q5).** The concrete fix is picked from the
deployment: **Cloudflare** → a rate-limiting rule in the dashboard/`wrangler` + an in-worker KV or
Durable-Object per-IP counter; **Vercel/Next** → Vercel Firewall rule + `@upstash/ratelimit` on the
route handler; **Express/Fastify** → `express-rate-limit` / `rate-limiter-flexible` on the router;
**FastAPI** → `slowapi`; **Django/DRF** → throttle classes / `django-ratelimit`; **Rails** →
`Rack::Attack`. Auth & OTP need **per-IP AND per-account**; SMS/email add a **global** cap; LLM routes get a
**request limiter** here — per-user usage quotas and provider spend caps are `ai-integration`
C1/C2's fix (cross-reference, don't prescribe them in an R3 row).

| Finding | Non-technical | Senior |
| --- | --- | --- |
| R1 auth, no limiter | "Anyone can hammer your login/reset/code endpoint as fast as they like — that's how passwords get brute-forced and accounts enumerated. Add a limit per user and per IP." | "Mount `express-rate-limit`/`@upstash/ratelimit`/`slowapi`/`Rack::Attack` on the auth routes, per-IP **and** per-account; add a Cloudflare/Vercel edge rule as defence-in-depth. Verify it dominates the route and runs before the work." |
| R2 send, no caps | "Nothing stops someone triggering thousands of texts/emails through your app — they run up your bill (toll fraud) or spam a victim. Cap it per IP, per account, and overall." | "Per-IP + per-account + global send caps on the SMS/email route; add a provider spend cap and a billing alert. Per-IP defeats one attacker, per-account defeats victim-billing, global caps the bill." |
| R3 LLM, no limiter | "One person (or a bot in a loop) can hammer your AI endpoint as fast as they like and drain your budget in minutes. Add a request limit." | "Mount a per-IP + per-account limiter on the model route. A `while(true)` on an unthrottled `/api/chat` is the budget bomb. (Per-user usage quotas / provider spend caps are the ai-integration C1/C2 fix — see that finding.)" |
| R5 client counter | "Your rate limit is a number the user's own browser sends — they just change it. The count has to live on your server where they can't touch it." | "Server-authoritative counter (Redis/Upstash keyed on account+IP), decremented server-side; never read the attempt count from `req.body`/a header/`localStorage`. A client-fed limit is worse than none." |
| R6 spoofable key | "Your limit is keyed on an address header the attacker can fake on every request, so it never actually limits anyone. Key it on something they can't change." | "Set `trust proxy` to the real proxy count / a trusted-proxy allowlist so `req.ip` is the true client IP; don't key on raw `X-Forwarded-For`. Combine with a per-account key." |
| R7 in-memory store | "Your limit is remembered only inside one server process — on serverless/multiple servers it resets constantly, so it barely limits anything in production. Use a shared store." | "Move the counter to Redis/Upstash (shared, durable across cold starts/instances); an in-memory `Map` / default `express-rate-limit` store is per-process and near-useless under scale-out." |
| R8 world-writable store | "Your limit counter is stored where the user can edit it — they just reset it to zero. Store it somewhere only your server can write." | "Move counters off the public table/collection to a private schema / Upstash / server-only store; a Supabase public table or client-writable Firestore doc lets the user reset their own bucket via the API." |
| R9 edge-only | "Your site-wide traffic cap doesn't stop someone targeting one account (e.g. OTP-bombing one phone) across many addresses. Add a per-account limit inside the app." | "Edge per-IP throttling ≠ per-account cap; add an in-app per-account limiter on auth/OTP where the identity is known. Keep the edge rule as the outer layer." |
| R10 off-repo | "I couldn't find any rate limiting in your code for these sensitive endpoints. It might be set up at your host (Cloudflare/Vercel) — please confirm it, because if it's not there, these are wide open." | "No in-repo limiter or committed edge config found on the auth/OTP/LLM routes — verify a Cloudflare/Vercel/nginx rate rule actually covers them; if not, add one per R1–R3." |

The emit gate is structural (abuse-prone endpoint + no server-authoritative limiter dominating it, OR
a client-defeatable limiter) — not a numeric float — so two runs of the same repo at the same tier
yield the same verdict. This module owns the rate-limit fact; `input-data-safety`'s E-series defers to
it and emits no row.
