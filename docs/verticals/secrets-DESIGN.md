# Vertical: Secrets & credentials (`key: secrets`)

Design doc for the `secrets` module of the production-scan skill. Conforms to the 5-section
contract in `references/_TEMPLATE.md`. Honors the honesty rule (`docs/DESIGN.md` §"Statically
provable vs. inferred"): only statically-provable findings may be `fatal`; runtime/dashboard-
dependent risks (live validity, external exposure, IAM scope, dashboard-side RLS) are
`needs-check` and capped at `serious`.

**Research verdict:** recommendation=`adapt`, coverage=`partial`. We do not shell out to a
scanner; we **reuse gitleaks' detection structure and rule corpus as LLM-executed rules** —
but each mechanical step is delegated to a **deterministic command** (a regex run, an inline
entropy script, `git` plumbing, `base64 -d`) so two runs of the same repo produce the same
findings (`docs/DESIGN.md` repeatability invariant). The LLM's job is the part a regex tool
can't do: **cross-file semantic reasoning** — a public client key (Supabase `anon` / Firebase
web config) becomes a real finding only when paired with permissive access config (RLS off /
`allow read, write: if true`). That is CVE-2025-48757's anon-vs-service_role confusion, and it
is this module's headline finding type.

**What is provable vs. not (read this first).** A production-shaped, entropy-passing, live-
prefixed value in a tracked file is **provable as credential-shaped material that is exposed in
the repo** → `fatal`-eligible. What is NOT provable from a static read and therefore stays
`needs-check`: whether the credential is currently **valid/active/unrotated**, whether the repo
was actually **pushed externally**, and how much access it **actually grants** (IAM/grants can
restrict a service-account key; RLS/grants govern an `anon` key). We report exposed material with
confidence `confirmed` for the exposure, and qualify live-validity/blast-radius as `needs-check`
in the description. We never assert "confirmed full breach."

The output target is `scan-report.json` verticals entry `{ "key": "secrets", ... }`. Evidence
string is the pinned schema verbatim: `"<path>:<line> — <one-line description>"` + a
`confidence: confirmed | needs-check` flag.

---

## 1. Applies when

**Always applies.** Every repo can leak a secret; there is no project shape that exempts it.

There is no whole-vertical N/A path. Per-step "cannot inspect" wording:
- **Empty / unreadable repo** (no readable source files): emit **one vertical-level note**
  `"Secrets scan limited — no readable source files (<reason>)"`, status `pass`, zero findings.
  Do NOT emit per-finding `needs-check` — there are no findings to attach it to.
- **Not a git repo:** `History scan N/A — not a git repository (cannot inspect history).` Still
  run the working-tree scan.
- **Files too large / binary-only:** scan what is readable; note `"Secrets scan partial —
  <N> files skipped (binary/too large)"` as a coverage caveat, not a finding.

## 2. What to look for

Each pattern is tagged `provable` (the **exposure** is confirmable from a static read → may be
`fatal`; live validity/scope still qualified `needs-check` in prose) or `needs-check` (the
finding itself needs runtime/dashboard/decode-and-reason → capped at `serious`). Search method is
given for each so the run is mechanical, not vibes.

**Pipeline shape (mirrors gitleaks correctly).** gitleaks does NOT apply one global keyword
allowlist before its regexes. Each rule carries its **own** keyword(s) used only as an internal
Aho-Corasick *optimization*, and the prefix/regex still runs against all content. So:

- **Stage 1 (provider-prefix anchors) runs against ALL non-excluded files UNCONDITIONALLY.**
  These anchors are already high-precision and cheap; there is **no** keyword pre-gate in front
  of them. A bare token in a string or JSON value — `const t = "ghp_…"`, `"AKIA…"` in a config,
  `xoxb-…`, `sk-ant-…`, `sb_secret_…` — must be caught even though the line contains none of
  {key,token,secret,…}.
- **The keyword pre-filter gates ONLY Stage 2** (generic high-entropy assignment), the genuinely
  expensive path. The prefilter is **per-rule**, not a global pre-pass: Stage 2's own regex
  carries the keyword in its name group, so it is self-gating.

**Stage 1 — provider-prefix corpus (high-precision anchors, `provable`, no keyword gate).**
Each anchor is a concrete regex: **prefix + charset + length + boundary**, not a bare prefix
string. Disambiguate underscore (Stripe `sk_`) from hyphen (OpenAI `sk-`) explicitly so an
executor never conflates them. Prioritized mainstream-first (per CLAUDE.md).

| Provider | Regex (give the executor this, not a prefix) | Sev / route |
| --- | --- | --- |
| **Connection string w/ inline creds** | `\b(postgres(?:ql)?|mongodb(?:\+srv)?|redis|rediss|amqp|mysql)://[^:/@\s]+:[^@\s]+@` | **provable, high** — a static, frequently-live DB password. Capture only the URI scheme + host for evidence; never the password. |
| AWS access-key ID | `\b(AKIA|ASIA)[0-9A-Z]{16}\b` | **key ID, not the secret.** Pair with the secret value (see below). ID alone = `needs-check`/serious; ID + paired 40-char secret = provable/high. |
| AWS secret access key | `(?i)aws.{0,20}?(secret|access).{0,20}?['"][0-9A-Za-z/+]{40}['"]` within proximity of an AKIA/ASIA ID or an `aws_secret_access_key` name | provable when paired; entropy-confirmed |
| Stripe secret | `\bsk_live_[0-9A-Za-z]{20,}` (live=high) · `\brk_live_[0-9A-Za-z]{20,}` · `\bsk_test_[0-9A-Za-z]{20,}` / `\brk_test_` (real test key, see §3) | underscore. live vs test is the severity split |
| Stripe publishable | `\bpk_(live|test)_[0-9A-Za-z]{20,}` | public by design → minor/hygiene |
| Stripe webhook secret | `\bwhsec_[0-9A-Za-z]{20,}` | provable, high |
| GitHub | `\bghp_[0-9A-Za-z]{36}\b` · `gho_` · `ghu_` · `ghs_` · `ghr_` (refresh) · `github_pat_[0-9A-Za-z_]{22,}` | provable, high |
| Slack | bot/user/config: `\bxox[bpars]-[0-9A-Za-z-]{10,}` · app-level (separate prefix): `\bxapp-[0-9]-[A-Za-z0-9-]{20,}` | provable, high |
| Google API key | `\bAIza[0-9A-Za-z_\-]{35}\b` | **often intentionally client-visible** → `needs-check`, serious unless server-side use + unsafe/unrestricted is established (see §"Firebase/Google"). |
| Google OAuth | client secret `GOCSPX-[0-9A-Za-z_\-]{20,}` · access token `\bya29\.[0-9A-Za-z_\-]+` | provable, high |
| OpenAI | `\bsk-[A-Za-z0-9]{20,}` · `\bsk-proj-[A-Za-z0-9_\-]{20,}` (hyphen) | provable, high. The length/charset anchor stops `task-`, `risk-…` matches. |
| Anthropic | `\bsk-ant-[A-Za-z0-9_\-]{90,}` | provable, high |
| Supabase **legacy** | JWT `\beyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+` → decode (Stage 3) | role decides |
| Supabase **new (2025)** | `\bsb_secret_[0-9A-Za-z]{20,}` = service-equivalent; `\bsb_publishable_[0-9A-Za-z]{20,}` = public client | `sb_secret_` = **provable-fatal, NO decode needed**; `sb_publishable_` → Stage 4 cross-file |
| Twilio | account SID `\bAC[0-9a-f]{32}\b` · API key SID `\bSK[0-9a-f]{32}\b` · auth token via `(?i)twilio.{0,20}?(auth.?token).{0,20}?['"][0-9a-f]{32}['"]` | provable when value present |
| SendGrid | `\bSG\.[A-Za-z0-9_\-]{22}\.[A-Za-z0-9_\-]{43}\b` | provable, high |
| npm | `\bnpm_[0-9A-Za-z]{36}\b` | provable, high |
| PyPI | `\bpypi-AgEIcHlwaS5vcmc[0-9A-Za-z_\-]{50,}` | provable, high |
| Mailgun / Postmark | Mailgun `\bkey-[0-9a-f]{32}\b`; Postmark UUID-form server token (`(?i)postmark.{0,20}?[0-9a-f]{8}-[0-9a-f]{4}-…`) | provable when value present |
| GitLab PAT | `\bglpat-[0-9A-Za-z_\-]{20,}` | provable, high |
| Private keys | `-----BEGIN (RSA |EC |OPENSSH |PGP |DSA )?PRIVATE KEY-----` | provable, high |
| JWT session / `Authorization: Bearer` | `(?i)authorization:\s*bearer\s+eyJ[A-Za-z0-9_\-]+\.` | decode + classify; session tokens = `needs-check` (may be short-lived) |

**This corpus is the abbreviated set, not exhaustive.** It deliberately covers the mainstream
(per CLAUDE.md). The module note tells the executor: treat the table as the rule set, and if a
maintained gitleaks/trufflehog rule is recognized for a value, apply it the same way (prefix +
charset + length + per-rule entropy). New high-frequency formats (e.g. `.npmrc` `_authToken=`,
Docker `config.json` `auth`, kubeconfig `token:`, Azure connection strings) are caught by the
connection-string rule, the `Authorization: Bearer`/JWT rule, or Stage 2.

**Stage 2 — generic high-entropy assignment (`needs-check`; keyword-gated, the expensive path).**
Method: regex
`(?i)(api[_-]?key|secret|token|password|passwd|pwd|auth|credential)\s*[:=]\s*['"]?([^'"\s]{8,})['"]?`
— note the **8-char** floor (was 16; many real API tokens and DB passwords are shorter), and the
match also covers **unquoted** values (env-file / YAML scalar style). For YAML block scalars,
template literals, and multi-line `"""…"""` strings, apply the same name→value rule to the
assigned value. Then gate the captured value on entropy **computed deterministically** (see
below) AND a structure check. **Generic Stage 2 hits stay `needs-check`, capped at `serious` at
every tier** — entropy + a variable name proves the value is *suspicious*, not that it is secret
or grants access.

**Entropy — deterministic, per-rule, not a single magic number.** Do not eyeball Shannon
entropy. Run a tiny inline command on each candidate value, e.g.:
```bash
python3 -c 'import sys,math,collections as c;s=sys.argv[1];n=len(s);\
print(round(-sum((v/n)*math.log2(v/n) for v in c.Counter(s).values()),2))' "<value>"
```
- **Stage 1 prefix hits SKIP the entropy gate entirely** — the prefix already establishes
  confidence. (The original "global ~3.5 gate as a verification signal" inverted this.)
- **Stage 2** uses a **calibrated range, not one number**: token-shaped values typically ≥ ~3.5,
  but pair it with a structure check, never the bare threshold. Drop the candidate if it is a
  **UUID**, a **hex hash** of standard length (32/40/64), a **placeholder/stopword** (below), or
  reads as ordinary prose/identifier. Add a **non-entropy password path**: a value assigned to a
  `password|passwd|pwd` name that is short and low-diversity (e.g. `hunter2`) is still a finding
  even though its entropy is low — judged `needs-check`/serious.

**Stage 3 — decode-and-reason: service/admin vs public client key (the differentiator).** Same
string, very different blast radius. Decode is **bounded**: JWT payload decode is the one
mandatory decode; everything else is best-effort, single-pass (§"Decode bounds").
- **`sb_secret_`** → service-equivalent, **provable-fatal with NO base64 decode**. Newest
  Supabase projects (the greenfield vibe-coded targets) use this, not a JWT — it would be missed
  if we only decoded `eyJ…`.
- **Supabase legacy JWT** (`eyJ…`): base64-decode the **payload**, read the `role` claim.
  `role:"service_role"` = bypasses RLS → high; `role:"anon"` = public by design → routes to
  Stage 4. Decoding the claim proves the **shape/intent**, NOT signature validity, project
  binding, expiry, or current acceptance → live validity stays `needs-check` in prose.
- **Firebase Admin SDK JSON** (`provable`). JSON match `"type":"service_account"` **and** a
  `"private_key"` field → server admin credential material. Report exposed private-key material;
  do **not** claim a confirmed full breach (IAM may restrict the service account). Distinct from
  the Firebase **web config** (`apiKey`/`authDomain`/`projectId`), which is public by design
  (Stage 4).

**Stage 4 — cross-file semantic (the headline, mostly `needs-check`; one `provable` branch).**
A public client key **alone** is a false positive to flag as "exposed secret." The finding is
about whether access is open. Mutually-exclusive outcomes (no double-counting):

| Outcome | Condition (in repo) | Classification |
| --- | --- | --- |
| **Confirmed permissive** | Public key present **and** a rule file in the repo grants open access | **provable** — eligible for `fatal` at Launch-ready+ (a confirmed open data store; only "prod uses this exact file" is uncertain) |
| **Unknown (externally governed)** | Public key present **and** no rule file found in repo | **needs-check**, capped `serious` — rules may live in the dashboard |
| **Confirmed restrictive** | Public key present **and** rules in repo restrict access | not a finding (note as checked) |

Rule-file parsing is **per backend, syntax-aware** (the original applied Firestore syntax to
everything):
- **Supabase RLS:** `supabase/migrations/*.sql`, `*.policy.sql`. "Permissive" = a policy with
  `using (true)` / `with check (true)`, or `alter table … disable row level security`. Account
  for **role, command (select/insert/…), table, and migration order** — a later migration may
  re-enable RLS; "intentional public read" (`for select` only) is not the same as open write.
  Absence of any RLS for a table with an `anon` key = **potential anonymous access** (describe as
  potential — grants/ownership/schema exposure still govern it), `needs-check`.
- **Firestore:** `firestore.rules` with `allow read, write: if true`. Parse the matched
  `allow <ops>: if <cond>` per path/op.
- **Realtime Database:** `database.rules.json` with `".read": true` / `".write": true` (different
  syntax from Firestore).
- **Cloud Storage:** `storage.rules` — separate parser, same `allow … : if true` shape.

**Stage 5 — `.env` exposure & hygiene (`provable` for tracked exposure; hygiene is `minor`).**
Distinguish **tracked exposure** from **preventive hygiene** using git plumbing, not globbing:
- **Tracked `.env`:** `git ls-files | grep -E '(^|/)\.env'` — a `.env` that is actually tracked
  is real exposure. Then **inspect its contents** with Stage 1/2 before scoring: severity derives
  from what is inside (a tracked `.env` containing a live-prefixed key = high; a tracked
  placeholder-only `.env` = minor hygiene). Cite the offending line, not the file's mere presence.
- **`.gitignore` hygiene:** if `.env*` is not in `.gitignore` but no `.env` is tracked, that is
  **preventive hygiene** (`minor`) — a hypothetical future leak, not a current one. Never `fatal`.
- Use `git check-ignore .env` to confirm ignore status rather than substring-matching
  `.gitignore`.

**Stage 6 — git-history scan (`provable` exposure; current validity `needs-check`; separate
pass).** Per `docs/DESIGN.md`, history is an explicit extra step. **Apply the SAME detectors
(Stage 1 prefixes + Stage 2 generic + connection-string) to history**, not a per-prefix pickaxe:
- One pass: `git log -p --all --full-history` piped into a **local redacting scanner** (the same
  detector commands), so a secret type absent from a per-prefix loop, or a generic/connection-
  string secret committed then removed, is still caught. Do **not** use `| head` (it truncates
  before the matching commit on large repos → false negatives).
- Belt-and-suspenders: `git log -p --all --full-history -- '.env*'`.
- **Redaction:** `git log -p` prints full secret values. Run the detection locally and pass only
  **fingerprints, locations, and truncated metadata** onward (prefix + `…`, commit sha) — never
  the raw value into evidence or the transcript.
- A history hit confirms the value was **present in history**; it does **not** prove the value is
  currently valid, was pushed externally, or is unrotated → exposure `confirmed`, current
  validity `needs-check` unless current reuse in HEAD is also shown.

**Verification by entropy+context, not by hitting the provider API (trufflehog concept, no live
calls — we are a fast static audit).** Low-confidence (downgrade or drop): values matching
`example`, `test`, `sample`, `your_`, `changeme`, `dummy`, `xxxxx`, `placeholder`, `localhost`,
`endpoint`, `client`, the canonical `AKIAIOSFODNN7EXAMPLE`. **A matched prefix or `.env` path is
not by itself evidence — inspect/validate the matched value** (documentation snippets and
placeholders match prefixes too).

**Scope controls (downgrade, do not blanket-suppress).** The original hard-excluded test/example/
build dirs; real teams commit live keys there (`.env.example` filled with real values is a classic
vibe-coder mistake).
- **Test / fixtures / mocks / `.example` / `.sample`:** still run **Stage 1 prefix matching**
  (high-confidence, live-prefixed) inside them; emit at **reduced severity / `needs-check`**
  ("live-looking key in an example file — verify it isn't real"). Only suppress generic Stage 2
  entropy hits here. A `sk_live_` / `sb_secret_` in `.env.example` must NOT be silently dropped.
- **Lockfiles (`package-lock.json`, `yarn.lock`, `*.lock`):** skip Stage 2; still run the
  connection-string + `_authToken` rules (authenticated package URLs leak here).
- **`dist/`, `build/`, vendored, `*.min.js`:** do NOT blanket-skip — these are **deployed
  artifacts**. Run **Stage 1 high-confidence prefix rules** against tracked artifacts (a key
  bundled into shipped JS is exposed to every visitor). Suppress only noisy Stage 2.
- **Allow-comments (`# gitleaks:allow`, `// pragma: allowlist secret`):** honor only as a
  **rule-specific** suppression and **still report** live-prefixed material as
  "suppressed by allow-comment — verify" (`needs-check`); a blanket inline comment must not
  silently erase a genuine credential.

**Decode bounds (mechanical).** Decode **at most ONE layer**, and only for a value that is (a)
valid base64/hex/percent-encoded AND (b) sits in a secret-named assignment or already passed a
keyword gate. The single mandatory decode is the **JWT payload**. All other decoding is
best-effort single-pass — do not recursively decode arbitrary high-entropy strings (random
base64 decodes to garbage that may coincidentally contain a keyword → noise).

## 3. Per-tier severity table

Rows = finding type. Cells = `fatal | serious | minor | N-A`. Notes baked into the rows:
- **Exposed service/admin credential material** in tracked source is `fatal` at every tier — the
  exposure is provable and cannot be made safe by being small. We say "exposed" (provable), not
  "confirmed full breach" (validity/IAM scope is `needs-check`).
- **Generic high-entropy** stays `needs-check` → capped `serious` at every tier (never `fatal`).
- **`.env`/`.gitignore` hygiene** severity **derives from contents**; a placeholder-only or
  preventive-hygiene case is `minor`, not `fatal`.
- **Tier upgrade from detection** fires only on **non-dead, real** application usage of a live
  credential — a `sk_live_` in dead documentation/synthetic content does **not** force a tier up.

| Finding | Hobby / Demo | Launch-ready | Scale / Commercial | Confidence |
| --- | --- | --- | --- | --- |
| Live service/admin credential material in tracked source (paired AWS secret, Stripe `sk_live_`/`rk_live_`/`whsec_`, GitHub/GitLab/npm/PyPI token, OpenAI/Anthropic, Slack, Google OAuth/`ya29.`, Twilio/SendGrid value, Supabase `sb_secret_` or `service_role` JWT, Firebase Admin SDK `private_key`, `BEGIN … PRIVATE KEY`, connection string with inline password) | fatal | fatal | fatal | confirmed (exposure); validity needs-check |
| Same credential material found in git **history** (deleted from HEAD) | fatal | fatal | fatal | confirmed (presence); current validity needs-check |
| Tracked `.env` whose **contents** include a live-prefixed/entropy-passing key | serious | fatal | fatal | confirmed |
| Tracked `.env` with **placeholder-only** contents, OR `.env*` missing from `.gitignore` (no tracked `.env`) | minor | minor | minor | confirmed (hygiene) |
| Generic high-entropy secret assigned in tracked source (no live prefix, not a stopword) | minor | serious | serious | needs-check |
| Public client key (Supabase `anon`/`sb_publishable_` / Firebase web config) **+ permissive rule file confirmed in repo** (`using (true)`, `allow …: if true`, `".write": true`, RLS disabled) | serious | fatal | fatal | confirmed (open store); live-prod use needs-check |
| Public client key **+ NO rule file found in repo** (rules may be dashboard-side) | minor | serious | serious | needs-check |
| AWS access-key **ID alone** (no paired secret value found) | minor | serious | serious | needs-check |
| Google `AIza…` browser key (no server-side use / unsafe restriction established) | minor | minor | serious | needs-check |
| Real `sk_test_`/`rk_test_` test key (live test-mode access, not a placeholder) | minor | minor | minor | confirmed |
| Synthetic placeholder / `EXAMPLE` / `dummy` / `your_…` value | minor | minor | minor | confirmed |
| Public client key alone (anon/web), confirmed-restrictive or no permissive config | N-A | N-A | N-A | — |

Tier rule (from `references/tiers.md`): take the highest tier any answer implies; **detected
reality upgrades the tier** — but only on **real (non-dead) usage** of a live credential or a
real `users`/`password` table. An exposed service-equivalent key (`sb_secret_`, `service_role`,
admin `private_key`) is `fatal` irrespective of tier, so the verdict floor is `Do not launch`.

## 4. Calibrated examples (2–3)

**A — service-equivalent key, two formats (decode-or-prefix → fatal at every tier):**
```ts
// src/lib/supabase.ts:7  (tracked) — LEGACY JWT format
const supabase = createClient(URL, "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0...")
// src/lib/supabase.ts:8  (tracked) — NEW 2025 format
const admin = createClient(URL, "sb_secret_Xa9...")
```
JWT: base64-decode the payload → `{"role":"service_role"}`. `sb_secret_`: provable **without any
decode** — the prefix alone is the service-equivalent key. → **fatal, confirmed (exposure)** at
every tier. It bypasses RLS and grants admin DB access; shipped in tracked source it is exposed
the moment the repo is pushed. (We say "exposed credential material," not "confirmed breach" —
current validity is `needs-check`.) Contrast: the JWT with `{"role":"anon"}` is NOT this finding
→ Example C.

**B — real `sk_test_` key vs. synthetic placeholder (verification-by-context → minor):**
```js
// src/checkout.js:14
const stripe = Stripe("sk_test_51HxampleAAAA...")
```
→ **minor, confirmed** at every tier. A real `sk_test_` is a *live test-mode* key (can touch
test data) — separate it from a synthetic `your_stripe_key_here` placeholder, but neither is a
breach. Note it for hygiene ("don't ship test keys"); do not hard-cap. Same line with
`sk_live_` → fatal.

**C — anon key + no RLS in repo (cross-file semantic, the differentiator → needs-check):**
```ts
// src/lib/supabase.ts:3
const supabase = createClient(URL, "eyJ...role:anon...")   // public by design
// supabase/migrations/*.sql — no RLS policy found for any table; "row level security" = 0 hits
```
→ **serious, needs-check** at Launch-ready (minor at Hobby). The anon key is public by design —
exposing it is fine. The finding is **semantic**: a public key + no RLS in repo means **potential
anonymous access** (CVE-2025-48757 confusion) — but grants/ownership still govern it and rules may
live in the dashboard, so `needs-check`, capped `serious`. If instead `firestore.rules` /
`*.policy.sql` in the repo contained `allow read, write: if true` / `using (true)`, that is a
**confirmed open data store** → `fatal` at Launch-ready+ (Stage 4 "confirmed permissive" branch).

## 5. Evidence + fix

Evidence uses the pinned shape verbatim: `"<path>:<line> — <one-line description>"`, with the
`confidence` flag. **Never put the raw secret value in evidence** (`.production-scan/` may be
shared) — truncate to prefix + `…` (e.g. `sk_live_51H…`); for connection strings cite scheme +
host only, never the password. For history hits cite the commit:
`"git history (commit <sha>) — Stripe sk_live_ key in deleted .env (current validity unverified)"`.

Examples:
- `src/lib/supabase.ts:7 — Supabase service_role key hardcoded (decoded role:service_role)` ·
  `confidence: confirmed`
- `src/lib/supabase.ts:8 — Supabase sb_secret_ service key hardcoded (no decode needed)` ·
  `confidence: confirmed`
- `config/db.ts:4 — Postgres connection string with inline password (postgres://…@db.host)` ·
  `confidence: confirmed`
- `.env:1 — tracked .env contains a live-prefixed key (sk_live_…)` · `confidence: confirmed`
- `src/lib/supabase.ts:3 — anon key present; no RLS policy found in repo (potential anon access)` ·
  `confidence: needs-check`
- `firestore.rules:5 — allow read, write: if true (confirmed open data store)` ·
  `confidence: confirmed`

Fixes (VibeCheck-style: copy-paste, hand-straight-to-your-AI-tool, phrased at Q5 comm-level):
- **Service/admin key in source (senior):** "Remove the hardcoded key; load from `process.env`.
  Rotate it now in the provider dashboard (the committed value is burned). Then purge it from git
  history (`git filter-repo` / BFG) — deleting the file does not unleak it."
- **Service/admin key (non-technical):** "This is a master password to your whole backend, written
  right in your code. 1) In your <Stripe/Supabase> dashboard, create a new key and delete this one
  (it's already exposed). 2) Tell your AI tool: 'move this key into an environment variable and
  remove it from the code.' 3) Ask it to also remove the key from old versions (git history),
  because deleting the line isn't enough."
- **Connection string with inline password:** "Your database URL has the password baked into it,
  in code. Move the whole URL to an environment variable, and change the database password — the
  old one is exposed."
- **Committed `.env` (real key inside):** "`git rm --cached .env`, add `.env*` to `.gitignore`,
  and rotate everything that was inside — a pushed `.env` is already leaked."
- **`.env` hygiene only (no real key / not tracked):** "Add `.env*` to `.gitignore` so you don't
  accidentally commit secrets later. Nothing is leaked yet — this is prevention."
- **Public key + no confirmable RLS (needs-check):** "Your Supabase `anon` key is meant to be
  public — that part is fine. The risk is whether Row Level Security is ON. I couldn't see your
  policies in the code (they may be in the dashboard). Open Supabase → Authentication → Policies
  and confirm every table has RLS enabled; without it, anyone with this public key can read/write
  your whole database."
- **Confirmed permissive rule in repo (provable):** "Your rules file says `allow read, write: if
  true` — that means anyone on the internet can read and write your database right now. Replace it
  with real access rules (auth required) before launch."

---

## Review fold

Two independent reviews (CLAUDE: revise; CODEX: reject) were run on the prior draft. Both
converged on the same core defects. Resolution per item:

### Accepted — folded in

- **Stage 0 keyword gate vetoing Stage 1 anchors** (CLAUDE fatal#1, CODEX fatal#1): the single
  most consequential miss — bare tokens in strings/JSON contain no keyword and were dropped before
  the precise anchor ran. **Fixed:** removed the global Stage 0 pre-pass; Stage 1 prefix anchors
  now run against ALL non-excluded files unconditionally; the keyword prefilter gates ONLY Stage 2
  and is per-rule (mirrors gitleaks' Aho-Corasick optimization).
- **New Supabase key formats missed** (CLAUDE fatal#2): `sb_secret_`/`sb_publishable_` (2025) are
  not JWTs and had no corpus entry → newest projects' headline finding silently failed.
  **Fixed:** added both to Stage 1; `sb_secret_` is provable-fatal with no decode; JWT decode kept
  as legacy fallback; Examples A/C cover both formats.
- **Anchors not executable patterns** (CLAUDE serious#7, CODEX fatal#2): bare prefixes (`AKIA…`,
  `sk-`) lacked charset/length/boundary and conflated `sk_`/`sk-`. **Fixed:** every anchor is now
  a concrete regex with prefix+charset+length+`\b`, underscore vs hyphen disambiguated.
- **Missing high-frequency providers** (CLAUDE serious#3, CODEX fatal#3): **Fixed:** added Stripe
  `whsec_`, `ghr_`, Slack `xapp-`, Google OAuth/`ya29.`/`GOCSPX-`, Twilio, SendGrid `SG.`, npm,
  PyPI, Mailgun/Postmark, GitLab `glpat-`, JWT `Bearer`, and an explicit **connection-string-with-
  inline-credentials** detector (provable, frequently a live DB password), prioritized mainstream-
  first per CLAUDE.md.
- **Global ~3.5 entropy threshold** (CLAUDE serious#4, CODEX serious): **Fixed:** Stage 1 prefix
  hits skip entropy entirely; entropy applies only to Stage 2, computed by a deterministic inline
  script (not eyeballed), as a calibrated range + structure check; added UUID/hash exclusions and
  a non-entropy password path; lowered the 16-char floor to 8 and made unquoted/YAML/multiline
  values match.
- **History pickaxe + `| head` + raw-value exposure** (CLAUDE serious#5, CODEX fatal on git, CODEX
  serious on `git log -p` exposure): **Fixed:** single `git log -p --all --full-history` pass with
  the SAME detector set (prefixes + generic + connection-string), `| head` removed, output run
  through a local redactor so only fingerprints/locations/sha pass onward; `.env*` belt-and-
  suspenders kept; current validity marked needs-check.
- **Permissive-rule-in-repo under-rated** (CLAUDE serious#6, CODEX serious on rules): **Fixed:**
  Stage 4 split into mutually-exclusive outcomes — confirmed-permissive (provable, fatal-eligible
  at Launch-ready+), unknown/dashboard (needs-check, capped serious), confirmed-restrictive (not a
  finding). The provable open-store variant is no longer erased.
- **Test/example/dist hard-exclusion hides real keys** (CLAUDE minor, CODEX fatal on tests + CODEX
  serious on dist/lockfiles): **Fixed:** downgrade-not-suppress — Stage 1 prefix rules still run in
  test/example/dist/vendored files (deployed artifacts!) at reduced/needs-check severity; only
  noisy Stage 2 is suppressed there; lockfiles still scanned for `_authToken`/connection strings.
- **Unbounded decoding** (CLAUDE minor, CODEX serious): **Fixed:** decode at most one layer, only
  for valid-encoding values in a secret-named/keyword-gated context; JWT payload is the one
  mandatory decode; no recursive decoding of arbitrary high-entropy strings.
- **AWS AKIA/ASIA are key IDs, not secrets** (CODEX serious): **Fixed:** separated the ID rule
  from the secret-value rule; ID alone is needs-check/serious; ID+paired 40-char secret is
  provable. Pairing defined by proximity + name.
- **`AIza` keys often client-visible** (CODEX serious): **Fixed:** classified needs-check, capped
  serious unless server-side use + unsafe restriction established.
- **"Confirmed full breach" / IAM scope / validity / external exposure not provable** (CODEX
  fatals on validity, decode-validity, service-account scope, history validity): **Fixed:** added
  an explicit "provable vs not" preamble; we report *exposure* as confirmed and qualify
  live-validity / blast-radius / IAM scope as needs-check; dropped "confirmed full breach" wording
  everywhere.
- **Generic high-entropy fatal at Scale** (CODEX fatal): **Fixed:** generic Stage 2 stays
  needs-check, capped serious at every tier (no longer fatal at Scale).
- **`.env` hygiene over-severe + globbing vs tracking** (CODEX fatals on `.env`): **Fixed:** use
  `git ls-files`/`git check-ignore` to distinguish tracked exposure from preventive hygiene;
  severity derives from `.env` *contents*; placeholder-only/preventive cases are minor, never
  fatal; inspect the value, don't flag path presence.
- **`sk_test_` conflated with placeholders** (CODEX serious): **Fixed:** separate "real test key"
  row from "synthetic placeholder" row; Example B updated.
- **Anon-without-RLS ≠ admin token** (CODEX serious): **Fixed:** described as "potential anonymous
  access," noting grants/ownership/schema still govern it.
- **`using (true)` ignores role/command/order; Firestore syntax misapplied; Storage omitted**
  (CODEX serious x2): **Fixed:** Stage 4 parsing is per-backend (Supabase RLS w/ role+command+
  migration-order, Firestore, Realtime DB `.read`/`.write`, Cloud Storage) and table/op aware.
- **Allow-comment can suppress a real credential** (CODEX serious): **Fixed:** allow-comments are
  rule-specific only and live-prefixed material is still reported as "suppressed — verify."
- **`sk_live_` in dead docs forcing tier upgrade** (CODEX serious): **Fixed:** tier upgrade fires
  only on real (non-dead) usage of a live credential.
- **Path/substring presence treated as evidence** (CODEX serious): **Fixed:** explicit rule —
  inspect/validate the matched value; a prefix or `.env` path alone is not evidence.
- **"No rules" both a finding and N/A** (CODEX serious): **Fixed:** the Stage 4 mutually-exclusive
  table removes the contradiction.
- **Empty-repo "per-finding needs-check" nonsensical** (CLAUDE minor, CODEX minor): **Fixed:** §1
  now emits a single vertical-level coverage note with status pass and zero findings; added
  binary/too-large coverage wording.
- **LLM repeatability** (CODEX fatal, partial): **Accepted in spirit** — every mechanical step
  (regex, entropy, git traversal, base64) is now delegated to a deterministic command so two runs
  match.

### Rejected — with reason

- **CODEX fatal: "implement deterministic scanning/parsing code with a regression corpus; reserve
  the LLM for explanation only."** Rejected as written. It contradicts the locked design decision
  (`docs/DESIGN.md` §"Design decisions" #1: single LLM agent, no shelling to a separate scanner)
  and the product framing (an LLM static audit whose differentiator is cross-file semantic
  reasoning a regex tool can't do). The *valid kernel* — mechanical steps must be deterministic —
  is folded by delegating each mechanical step to a deterministic command while the LLM keeps the
  cross-file judgment. A full standalone scanner + maintained corpus is out of scope for v1
  (`docs/DESIGN.md` §"Out of scope").
- **CODEX fatal#3: "adopt and test a maintained secret-rule corpus instead of the abbreviated
  table."** Partially rejected. We keep an explicit, mainstream-first abbreviated corpus (CLAUDE.md
  prioritizes well-known entries; the module must stay LLM-readable and tight) but added a module
  note that the executor may apply a recognized gitleaks/trufflehog rule the same way. Vendoring
  and maintaining a 800-rule corpus is not v1 scope.
- **CODEX serious: "scan tracked/deployed artifacts" extended to ALL of dist/build.** Accepted for
  high-confidence Stage 1 rules; rejected for full Stage 2 entropy in minified bundles (noise —
  minified code is high-entropy by nature). This is the calibrated middle the fold takes.
