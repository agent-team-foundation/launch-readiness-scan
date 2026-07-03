# AI / LLM integration security (`key: ai-integration`)

Covers: exposed AI-provider keys shipped to the client (OpenAI / Anthropic / Google / Mistral / Cohere
/ Groq / Together / Replicate / OpenRouter, etc.), model calls made **direct from the client** with no
server-side proxy, **missing usage / spend caps** (the "burned account" — an attacker drains your
billing), **prompt injection** (untrusted input concatenated into instructions, tool-calling with no
guard), and **unsafe rendering / execution of model output** (LLM output → `dangerouslySetInnerHTML` /
`eval` / shell / raw SQL).

Evidence shape (pinned in SKILL.md, reused verbatim): `"<path>:<line> — <one-line description>"` plus a
`confidence: confirmed | needs-check` flag. Cite the concrete signal (the client-reachable key, the
direct-from-client call, the concatenation, the render sink) — never paste the raw key value (truncate
to prefix + `…`).

**Emit gate (NOT a numeric confidence float):** a finding is `confirmed` only when the offending
fact is **fully visible in the static read** — a provider key behind a client-public prefix, a model
SDK imported in a client bundle, untrusted input string-built into a prompt, or model output flowing
into a dangerous sink in the same/one-hop-visible code path. Anything requiring a dashboard, runtime,
or off-repo config (whether a spend cap is set in the provider console; whether an env var is actually
client-reachable at build time) is `needs-check`, capped at `serious` — never dropped, never silently
fatal. Two runs of the same repo must agree.

**Ownership (per SKILL.md Step 4 matrix) — read this before emitting anything:**
- **The exposed-credential MATERIAL is owned by `secrets`.** An AI provider key that is a real
  secret sitting in a client-public env var / client bundle is *credential exposure* — `secrets`
  emits that `findings[]` row against its table (fatal at every tier). This module **DETECTS the
  key-to-client fact for the AI-billing-drain narrative** (section A) but emits **NO `findings[]`
  row for the raw key exposure** — cross-reference the `secrets` finding `id`. What this module DOES
  own is the *architectural* fact that flows from it: **no server-side proxy** (B) and **no spend /
  usage cap** (C). Those are AI-integration findings, not secrets findings.
- **Prompt-injection into a downstream SQL / shell / eval sink** where the model output is the taint:
  the *sink-side* injection (model output → `cursor.execute` string-built, → `child_process.exec`, →
  `eval`) is owned by **`input-data-safety`** (A / C / C5) — model output is just another untrusted
  source there. This module owns the **prompt-construction** side (untrusted input mixed into
  instructions, D) and the **render** side (model output → HTML/DOM, E) and the **tool-calling guard**
  side (F). When model output reaches a SQL/shell/eval sink, note it in prose and cross-reference the
  `input-data-safety` finding `id`; do not emit a duplicate row.
- **Mobile surfaces:** when the direct-from-client model call happens in a **mobile app**
  (React Native / Expo / native), the emitted row is `mobile` **M2**'s (no-backend-proxy on the
  mobile surface, which enumerates AI hosts) — B1 emits only for **web** clients. Cross-reference
  the `mobile-m2-<anchor>` id; never emit both for one call site.
- **Rate limiting on the AI endpoint** (per-IP / per-account request throttle on the route) is owned
  by **`rate-limiting` (R3)**. This module's C is about **provider spend / token caps** (the money
  event), which is distinct and AI-specific — emit C here; if the same route also lacks a request
  limiter, that is `rate-limiting` R3's row, cross-referenced (`rate-limiting-r3-<anchor>`).
  Different control, different fix; the two cross-reference, never duplicate.

**Schema is closed (SKILL.md Step 7).** A `findings[]` object has exactly
`id / severity / confidence / evidence / rule / fix` — nothing else. Pattern tags (`provable` /
`needs-check` / `exoneration`) are **not** emitted fields: `provable` → `confidence: confirmed`,
`needs-check` → `confidence: needs-check`, `exoneration` rows never produce a finding. Fold the
"why it matters" into `evidence`, the fix into `fix`.

---

## 1. Applies when

Applies when the project **calls an LLM / generative-AI model** — a hosted provider SDK or its REST
endpoint is **imported AND used** in non-dead code (not merely present in a manifest). A signal
counts only if reachable from a deployable entrypoint; a hit only in `examples/`, `*.test.*`,
`__tests__/`, `fixtures/`, or otherwise-unreachable code does **not** make the vertical apply (and
must not upgrade the tier). When an import is present but usage is ambiguous (dynamic import,
build-flag branch), the vertical **applies** and findings are `needs-check` — bias toward auditing.

**Signals (any one, imported and used):**
- Provider SDK: `openai`, `@anthropic-ai/sdk`, `@google/generative-ai` / `@google-cloud/vertexai`,
  `@mistralai/mistralai`, `cohere-ai`, `groq-sdk`, `replicate`, `together-ai`, `@huggingface/inference`,
  `ollama` (hosted), `langchain`/`@langchain/*`, `llamaindex`, `ai` (Vercel AI SDK), `@ai-sdk/*`.
- Direct REST use: `fetch`/`axios`/`requests`/`httpx` to `api.openai.com`, `api.anthropic.com`,
  `generativelanguage.googleapis.com`, `api.mistral.ai`, `api.groq.com`, `api.cohere.ai`,
  `openrouter.ai`, `api.replicate.com`, `api.together.xyz`, or a configurable `baseURL` set to one.
- Config signal: an env var named `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` /
  `GROQ_API_KEY` / `MISTRAL_API_KEY` / `TOGETHER_API_KEY` / `REPLICATE_API_TOKEN` / `*_AI_KEY` that is
  read at a call site.

**Reachability ("imported AND used"):** *entrypoints* = deployable app paths (route handlers, server
entry, client components that ship to the browser, build config), EXCLUDING tests/fixtures/examples/
generated code. A model call behind an unresolved dynamic import → treat as used → applies,
finding `needs-check`. Never silently skip on ambiguity.

**N/A wording (emit verbatim when no signal fires):**
> `N/A — No LLM / generative-AI model call detected (no provider SDK or model REST endpoint imported and used); AI integration security not applicable.`

A project that merely *mentions* AI in docs, or vendors an unused SDK, skips this module.

---

## 2. What to look for

Each pattern is `provable` (confirmable from a static read → may reach `fatal`, subject to the
ownership carve-outs above) or `needs-check` (dashboard/runtime/build-config-dependent → capped at
`serious`). Search method given so the run is mechanical.

### A. Provider key reaching the client (detected here for the billing-drain narrative; the raw-key row is `secrets`')

**Primary detection = a real provider key value or key-typed env var sitting behind a client-public
prefix, or a provider SDK constructed in client-shipped code.** Client-public env prefixes (the value
is inlined into the browser/mobile bundle at build): `NEXT_PUBLIC_`, `VITE_`, `REACT_APP_`,
`EXPO_PUBLIC_`, `PUBLIC_` (SvelteKit/Astro), `NUXT_PUBLIC_`, `GATSBY_`, `import.meta.env.VITE_`.

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| A1 | An AI provider key behind a **client-public prefix** (`NEXT_PUBLIC_OPENAI_API_KEY`, `VITE_ANTHROPIC_API_KEY`, `EXPO_PUBLIC_*_API_KEY`, …) | `provable` | Grep the client-public prefixes crossed with `OPENAI`/`ANTHROPIC`/`GEMINI`/`GROQ`/`MISTRAL`/`COHERE`/`TOGETHER`/`REPLICATE`/`AI_KEY`/`AI_API_KEY`. The value is inlined into the shipped bundle → world-readable. **Raw-key-exposure row is owned by `secrets` (fatal at every tier there); emit NO row here — cross-reference the `secrets` finding `id`, then let this fact drive B (no proxy) and C (no cap) below.** |
| A2 | Provider SDK **constructed in client-shipped code** with a key — e.g. `new OpenAI({ apiKey, dangerouslyAllowBrowser: true })`, an SDK import inside a `"use client"` component / React Native screen / plain browser `<script>` | `provable` | Find provider-SDK constructors in files that ship to the client (client components, browser entry; a **mobile** SDK construction routes the no-proxy verdict to `mobile` M2, not B1). `dangerouslyAllowBrowser: true` is a slam-dunk marker the SDK itself flags. The **key material** is `secrets`' row; **this module owns the resulting "no server proxy" verdict (B1)**. |

### B. No server-side proxy for model calls (this module OWNS this)

A model call belongs on the server: the client sends the user's message to your backend, the backend
holds the key and calls the model. "On the server" = a route handler / server action / server
component / backend service — NOT a `"use client"` component, RN screen, or browser script.

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| B1 | A model call (SDK method or provider REST `fetch`) executed **directly from client-shipped code** — no backend proxy between the browser/app and the provider | `provable` | Locate model call sites (`.chat.completions.create`, `.messages.create`, `.generateContent`, `generateText`/`streamText`, provider REST `fetch`). If the call site is in **web** client-shipped code (client component, browser script) → fire. A **mobile** (RN/Expo/native) call site is `mobile` M2's row — cross-reference, do NOT fire B1. Even with a "restricted" key, the client can be driven to spend arbitrarily. **This is the AI-integration verdict** (distinct from A's key row). |
| B2 | Model call site whose server/client placement can't be statically resolved (framework convention, shared module imported by both, dynamic import) | `needs-check` | "Couldn't confirm `<file>` runs server-side — verify the model call and key never reach the client bundle." |

### C. Missing usage / spend caps — the "burned account" (this module OWNS this; distinct from request rate-limiting)

The money event: with no per-user and no global token/spend ceiling, one abusive user (or a leaked/
public endpoint) runs your provider bill to the limit. Provider-dashboard caps have lag and are
off-repo; **application-level caps are the in-repo control.**

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| C1 | A model-calling endpoint reachable by users with **no per-user usage/token/spend accounting** anywhere on the path (no usage counter, no quota table, no `max_tokens` bound tied to a per-user budget) | `needs-check` | For each user-reachable model call site, search the handler + one hop for any usage tracking (a `usage`/`tokens`/`quota`/`credits` increment, a per-user counter, a budget check that can reject). None found → fire. High-confidence when the endpoint is **unauthenticated** or public. |
| C2 | No **global** spend ceiling / circuit-breaker in the repo (nothing caps aggregate spend if per-user checks are bypassed or an endpoint is hammered) | `needs-check` | Search for any global token/cost accumulator, monthly-cap guard, or kill-switch flag around model calls. Absent → fire. Anchor to the model call site. |
| C3 | `max_tokens` / `maxOutputTokens` **unset or very large** on a user-reachable call (per-call cost is unbounded) | `provable` | Inspect each user-reachable call's params: no `max_tokens`/`max_output_tokens`/`maxTokens` set (or set to a very large literal) → each request can emit a maximal, expensive completion. Confirmable from the call itself. |

**Evidence form for C1/C2 (absence has no offending line):** anchor to the **model call site being
protected**, with the absence + searched scope in the description — e.g.
`api/chat/route.ts:22 — user-reachable model call, no per-user token/spend accounting (searched: handler + usage/quota/credits counters)`.
When only an off-repo cap could exist (provider dashboard) and there is no in-repo signal at all, use
the out-of-repo sentinel: `repo:0 — out-of-repo verification required: provider spend cap set in OpenAI/Anthropic dashboard`.

### D. Prompt injection — untrusted input mixed into instructions (this module OWNS the prompt-construction side)

The discriminator is **untrusted data placed where instructions live**, not the mere presence of user
input in a message. Putting user input in a `user`-role message is correct and expected; the finding
is when untrusted input is concatenated into the **system prompt / instruction preamble**, or when
untrusted-derived text (a fetched web page, a DB row, an uploaded doc — "indirect" injection) is fed
to a model that then **acts** (tool-calling) with no guard.

| # | Pattern | Tag | Fire when | Exonerate when |
| --- | --- | --- | --- | --- |
| D1 | Untrusted input **string-built into the system prompt / instruction block** | `provable` | `system`/instruction content assembled by `+` / template literal / f-string / `.format` with a request/user/DB-derived var (`` `You are… User says: ${userInput}` `` as the system role) | user input is passed as a separate `user`-role message and the system prompt is a static literal (structural separation — the correct shape) |
| D2 | **Indirect** injection: untrusted external content (scraped page, DB row, uploaded file, email body) placed into the prompt of a model that has **tool access / can act** | `needs-check` | retrieved/stored content flows into a prompt for a tool-enabled or action-taking model, with no delimiting/quoting/instruction-hierarchy and no output guard | content is clearly delimited as data and the model has no tools / cannot act, OR an output guard gates any action |
| D3 | User input concatenated into the prompt where the model output then drives a **privileged action** with no confirmation step | `needs-check` | user text → prompt → model output → a state-changing action (send email, delete, purchase) with no human/allowlist gate | a confirmation/allowlist gate dominates the action |

### E. Unsafe rendering of model output (this module OWNS render; SQL/shell/eval sinks defer to `input-data-safety`)

**Treat model output as untrusted user input.** A model can emit `<script>`, event-handler attributes,
`javascript:` URLs, or markdown that renders to active HTML. Rendering it into an HTML/DOM sink without
context-correct sanitizing is stored/reflected XSS with an LLM as the source.

| # | Sink / context | Tag | Fire when | Exonerate when |
| --- | --- | --- | --- | --- |
| E1 | React `dangerouslySetInnerHTML`; Vue `v-html`; Svelte `{@html}`; Angular `[innerHTML]`/`bypassSecurityTrust*` fed model output | `provable` | a model-response value flows into the sink | a context-correct sanitizer (`DOMPurify`, `sanitize-html`) immediately dominates the exact sink |
| E2 | `innerHTML`/`outerHTML`/`insertAdjacentHTML`/`document.write` / `iframe.srcdoc` assigned model output | `provable` | model output assigned to the DOM-HTML sink | sanitizer dominates; or `.textContent` used |
| E3 | Rendered markdown from model output with **raw-HTML passthrough enabled** (`marked` with `sanitize:false`/no sanitizer, `react-markdown` with `rehype-raw`, `markdown-it({html:true})`) | `provable` | model markdown rendered with raw HTML allowed | markdown renderer escapes HTML (default) or a sanitizer plugin is in the pipeline |
| E4 | Model output passed to `eval`/`new Function`/`vm`, or used to build a shell command or **raw SQL** | cross-ref | model output reaches `eval`/exec/SQL-build sink | — |

**E4 ownership:** model output → `eval`/`Function`/shell is **code/command injection owned by
`input-data-safety`** (C5 / C1–C4); model output → interpolated SQL is **SQL injection owned by
`input-data-safety`** (A). Model output is just another untrusted source there. **Do NOT emit an
`ai-integration` row for E4** — note it in prose and cross-reference the `input-data-safety` finding
`id`. (E1–E3 HTML/DOM rendering *is* emitted here.)

### F. Tool / function calling without guards (this module OWNS the tool-guard side)

If the model is given tools (DB queries, HTTP calls, file/shell ops, sending mail/money), the model's
requested tool + parameters are **untrusted** and must be validated before execution.

| # | Pattern | Tag | Fire when | Exonerate when |
| --- | --- | --- | --- | --- |
| F1 | A tool the model can call **executes model-supplied parameters with no schema/allowlist validation** | `needs-check` | tool handler takes the model's args and passes them to a DB/HTTP/fs/mail/payment op with no allowlist or schema check between | args validated against a schema (zod/pydantic/JSON-schema) or allowlist before the op |
| F2 | Model given a **broad/privileged capability** — "run this SQL", "run this shell", arbitrary HTTP fetch, write/delete — rather than a narrow least-privilege tool | `needs-check` | a tool named/shaped as raw-SQL, raw-shell, arbitrary-URL fetch, or unrestricted write is exposed to the model | tools are narrow, read-only where possible, parameterized (the model picks *which* record, not *what SQL*) |
| F3 | Model output/tool result triggers a **state-changing action** (send, purchase, delete, transfer) with no confirmation or allowlist | `needs-check` | action-taking tool with no human/allowlist gate on the effect | a confirmation step or allowlist dominates the effect |

*(When a tool builds raw SQL / shell from model args, the sink itself is `input-data-safety`'s A/C —
F flags the missing tool guard; cross-reference the sink finding rather than double-emitting it.)*

---

## 3. Per-tier severity table

Cells = `fatal | serious | minor | N-A`. Only `confirmed` (`provable`) rows may reach `fatal`; every
`needs-check` row is capped at `serious` at all tiers.

| Finding | Hobby / Demo | Launch-ready | Scale / Commercial | Confidence |
| --- | --- | --- | --- | --- |
| A1/A2 Provider key reaches the client (raw-key row → `secrets`; here drives B/C) | — | — | — | *(no row — cross-ref `secrets`)* |
| B1 Model call direct from client, no server proxy | **serious** | **fatal** | **fatal** | confirmed |
| B2 Server/client placement of the model call unconfirmable | minor | serious | serious | needs-check |
| C1 User-reachable model call, no per-user usage/spend cap | minor | serious | serious | needs-check |
| C2 No global spend ceiling / circuit-breaker in repo | minor | serious | serious | needs-check |
| C3 `max_tokens`/`maxOutputTokens` unset or very large (unbounded per-call cost) | minor | serious | serious | confirmed |
| D1 Untrusted input string-built into the SYSTEM prompt | minor | serious | serious | confirmed |
| D2 Indirect injection into a tool-enabled / action-taking model | minor | serious | serious | needs-check |
| D3 User→prompt→model drives a privileged action, no gate | minor | serious | **fatal** *(action-compromise)* | needs-check→see note |
| E1/E2 Model output into HTML/DOM sink, no sanitizer | minor | serious | serious | confirmed |
| E3 Model markdown rendered with raw-HTML passthrough on | minor | serious | serious | confirmed |
| E4 Model output → eval / shell / raw SQL | — | — | — | *(no row — cross-ref `input-data-safety`)* |
| F1 Tool executes model params with no schema/allowlist | minor | serious | serious | needs-check |
| F2 Model given broad/privileged (raw-SQL/shell/arbitrary-fetch) tool | minor | serious | **fatal** *(reaches RCE / arbitrary data)* | needs-check→see note |
| F3 Model/tool triggers state-changing action, no confirmation | minor | serious | **fatal** *(money/data-loss effect)* | needs-check |

Notes:
- **Only `provable` rows may reach `fatal`** (B1, C3, D1, E1–E3 are the confirmed rows). The
  `fatal`-at-Scale cells on `needs-check` rows (D3, F2, F3) are the **worst-case ceiling if the
  sub-fact confirms** — they are still reported as "likely / couldn't verify — check X" and only
  *contribute to the verdict at serious* until the actionable sink is confirmed. When the sink is
  confirmed (e.g. F2's tool provably builds raw shell from model args), the fact is owned by
  `input-data-safety` and reaches fatal *there*, not here.
- **The exposed AI key is NOT emitted here** — it is credential material owned by `secrets` (fatal
  at every tier in its table). Section A detects it only to justify the B (no-proxy) and C (no-cap)
  verdicts; cross-reference the `secrets` finding `id`.
- **Hobby:** B1 (direct-from-client model call) stays **serious** even at Hobby — a client-shipped key
  + no proxy is drainable by anyone who opens dev-tools regardless of user count (same logic as a
  repo-readable RCE / leaked service_role key being non-trivial at Hobby). Spend caps (C), prompt
  injection (D), and render/tool findings (E/F) are **minor** at Hobby (small blast radius, low spend)
  and upgrade the instant real users / a public deploy / real money is detected
  (**detect-overrides-calibration** → judge at Launch-ready even if the user said "just a demo").
- **C stays capped at serious** — a static read can't prove a provider-dashboard cap is *absent*
  (it's off-repo), so the no-cap verdict is `needs-check`; C3 (`max_tokens` unset) is the one
  `confirmed`, per-call-cost sub-fact.

**Needs-check-dominated runs:** when the AI findings are dominated by `needs-check` (e.g. only C1/C2
— can't confirm a spend cap, can't confirm the proxy boundary), the report MUST lead with the
billing-drain risk in plain terms: *"I could not confirm anything stops an attacker from running up
your AI bill — set a hard spend cap in your provider dashboard AND a per-user cap in the app before
launch."* Never let it read as a reassuring "go check a dashboard."

---

## 4. Calibrated examples

**Example 1 — provider SDK constructed in the browser (A2 + B1).** Launch-ready.
```ts
"use client";
import OpenAI from "openai";
const openai = new OpenAI({                       // chat.tsx:4
  apiKey: process.env.NEXT_PUBLIC_OPENAI_API_KEY, // A1 key material → secrets' row
  dangerouslyAllowBrowser: true,                  // B1 marker — call runs in the browser
});
```
→ The **key exposure** is a **fatal `secrets` finding** (cross-referenced, not emitted here). This
module emits **B1 = fatal** (Launch-ready/Scale; serious at Hobby) · `confirmed`: the model call runs
in the client with no server proxy, so anyone can read the key from the bundle *and* drive spend
directly. Fix = move the call to a server route; the browser talks only to your backend.

**Example 2 — user input concatenated into the SYSTEM prompt (D1).** Launch-ready.
```ts
const messages = [
  { role: "system", content: `You are a support bot. User: ${userMsg}` }, // bot.ts:12 — FIRES
];
```
→ **serious** at Launch-ready (minor at Hobby) · `confirmed` (D1). Untrusted `userMsg` is placed in
the **system** role, so a user can inject "ignore previous instructions…" as an instruction. **Contrast:**
`{role:"system", content:"You are a support bot."}` plus `{role:"user", content:userMsg}` is the
correct structural separation → **not a finding**. Putting user text in a `user` message is expected;
putting it in the instruction block is the defect.

**Example 3 — model output rendered as raw HTML (E1).** Launch-ready.
```tsx
<div dangerouslySetInnerHTML={{ __html: completion.choices[0].message.content }} /> // Answer.tsx:20
```
→ **serious** at Launch-ready (minor at Hobby) · `confirmed` (E1). Model output is untrusted and can
contain `<img onerror=…>` / `<script>`; rendering it via `dangerouslySetInnerHTML` with no sanitizer
is XSS with the LLM as the source. Fix = render as text, or `DOMPurify.sanitize(...)` immediately
before the sink. **Contrast:** `{completion…content}` as a React text child is auto-escaped → safe.

**Example 4 — no spend cap, unauthenticated chat endpoint (C1 + C3).** Launch-ready.
```ts
export async function POST(req: Request) {                 // api/chat/route.ts:8 — no auth, no usage counter
  const { prompt } = await req.json();
  return openai.chat.completions.create({ model: "gpt-4o", messages: [{role:"user", content: prompt}] });
} // no max_tokens (C3), no per-user quota / global cap (C1/C2)
```
→ **C1/C2 = serious** (`needs-check` — a provider-dashboard cap could exist off-repo), **C3 = serious**
(`confirmed` — `max_tokens` unset, unbounded per-call cost). A public endpoint with no cap is the
"burned account": one script drains the bill. Fix = require auth, meter tokens per user, set a global
ceiling, bound `max_tokens`, AND set a hard cap in the provider dashboard.

---

## 5. Evidence + fix

Cite the concrete signal in the pinned shape `"<path>:<line> — <desc>"` + the `confidence` flag.
**Never paste a raw key value** (truncate to prefix + `…`). Exactly **one `confidence` per finding**
(SKILL.md Step 4): `confirmed` for A/B1/C3/D1/E1–E3; `needs-check` for B2/C1/C2/D2/D3/F1–F3.

**Absence / out-of-repo evidence uses a deterministic sentinel, never pathless free text** — C1/C2
anchor to the protected model call site with the absence + searched scope in the description; a fact
verifiable only off-repo uses `repo:0 — out-of-repo verification required: <what to check>`. One
anchor per model call site so re-runs match.

**Deterministic `id` + canonical `rule` (SKILL.md Step 4).**
`id = "ai-integration-<check>-<normalized-anchor>"` (anchor = evidence `path:line`, non-alphanumerics
→ `_`, e.g. `ai-integration-b1-chat_tsx_4`, `ai-integration-c1-repo_0`). The `rule` is the exact
canonical one-liner below — same type ⇒ byte-identical `rule` across runs:

| check | `rule` (canonical one-liner) |
| --- | --- |
| B1 | `Never call the model from client code — proxy every model call through a server the client cannot bypass` |
| C1/C2 | `Never expose a model endpoint without per-user and global usage/spend caps (provider-dashboard caps lag)` |
| C3 | `Always bound max_tokens/maxOutputTokens on user-reachable model calls to cap per-request cost` |
| D1 | `Never concatenate untrusted input into the system prompt — keep instructions static, put user input in a user-role message` |
| D2/D3 | `Treat retrieved/user content as data, not instructions; gate any model-driven action behind validation` |
| E1/E2/E3 | `Treat model output as untrusted — sanitize for the exact output context before rendering it as HTML/DOM` |
| F1/F2/F3 | `Validate model tool-calls against a schema/allowlist, use least-privilege tools, and gate state-changing effects` |

Evidence examples:
- `chat.tsx:4 — OpenAI SDK constructed in a "use client" component (dangerouslyAllowBrowser); model call runs in browser, no server proxy` · confirmed
- `bot.ts:12 — userMsg interpolated into the system-role prompt string (prompt injection)` · confirmed
- `Answer.tsx:20 — model completion rendered via dangerouslySetInnerHTML with no sanitizer` · confirmed
- `api/chat/route.ts:22 — user-reachable model call, no per-user token/spend accounting (searched: handler + usage/quota/credits counters)` · needs-check
- `api/chat/route.ts:9 — model call has no max_tokens set; per-request cost unbounded` · confirmed
- `repo:0 — out-of-repo verification required: provider spend cap set in OpenAI/Anthropic dashboard` · needs-check
- `tools.ts:30 — model tool passes model-supplied args to db.query with no schema/allowlist (also see input-data-safety SQL sink)` · needs-check

**Fix (one line, at the user's communication level from Q5):**

| Finding | Non-technical | Senior |
| --- | --- | --- |
| No server proxy (B1) | "Your app talks to the AI service straight from the user's browser, which means your secret key ships to every visitor and anyone can rack up charges. Move the AI call to your server — the browser should only talk to your backend." | "Move the model call to a server route/action; client POSTs the message to your API, the server holds the key and calls the provider. Remove `dangerouslyAllowBrowser`; never use a client-public env prefix for the key." |
| No spend cap (C1–C3) | "Nothing stops someone from hammering your AI feature and running up a huge bill. Add a per-user limit in your app, a total spending cap in the provider's dashboard, and a max length on each answer." | "Meter tokens per user (quota table + reject on exceed), add a global cost ceiling/kill-switch, bound `max_tokens`, require auth on the endpoint, AND set a hard spend cap in the provider dashboard (their cap lags)." |
| Prompt injection (D) | "Your code mixes what the user types into the AI's instructions, so a user can tell the AI to ignore its rules. Keep your instructions separate from user text." | "Keep the system prompt a static literal; pass user input only as a `user`-role message. For retrieved/tool content, delimit as data and don't let the model act on it without validation/confirmation." |
| Unsafe render (E) | "The AI's answer is dropped straight into the page as HTML, so a malicious answer could run a script in your users' browsers. Show it as text, or clean it first." | "Render model output as text, or `DOMPurify.sanitize` immediately before the HTML sink; disable raw-HTML passthrough in your markdown renderer. Model output → eval/shell/SQL is handled in the input-data-safety module." |
| Tool guard (F) | "You've given the AI the ability to take actions; make sure it can only do a small, safe set of things and double-check anything it asks to run." | "Validate every model tool-call arg against a schema/allowlist; expose narrow least-privilege tools (no raw-SQL/shell/arbitrary-fetch); gate state-changing effects behind a confirmation/allowlist." |

The emit gate is structural (client-reachable key / direct-from-client call / untrusted-into-instructions
/ output-into-sink), not a numeric float — so two runs of the same repo yield the same verdict. The raw
key exposure defers to `secrets`; model-output-into-SQL/shell/eval defers to `input-data-safety`; this
module owns the no-proxy, no-cap, prompt-construction, HTML-render, and tool-guard verdicts.

---
