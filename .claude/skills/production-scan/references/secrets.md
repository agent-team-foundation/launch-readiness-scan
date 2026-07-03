# Secrets & credentials (`key: secrets`)

Evidence shape (pinned in SKILL.md, used verbatim): `"<path>:<line> — <one-line description>"`
plus `confidence: confirmed | needs-check`. **Never put a raw secret in evidence** — truncate to
prefix + `…` (`sk_live_51H…`); for connection strings cite scheme + host only, never the password.

**Provable vs. not.** A live-prefixed, entropy-passing value in a tracked file proves the
credential material is **exposed in the repo** → `fatal`-eligible (`confidence: confirmed` for the
exposure). It does NOT prove the credential is currently **valid / unrotated**, that the repo was
**pushed**, or how much access it **grants** (IAM / RLS / grants govern that) — qualify those as
`needs-check` in the description. Never write "confirmed full breach."

Run every mechanical step with a **deterministic command** (regex, the entropy script below,
`git` plumbing, `base64 -d`) so two runs of the same repo yield the same findings.

---

## 1. Applies when

**Always applies** — every repo can leak a secret. No whole-vertical N/A.

Per-step "cannot inspect" wording:
- Empty / unreadable repo (no readable source): emit ONE vertical-level note `"Secrets scan
  limited — no readable source files (<reason>)"`, status `pass`, zero findings. (Do NOT emit
  per-finding `needs-check` — there are no findings.)
- Not a git repo: `History scan N/A — not a git repository (cannot inspect history).` Still run
  the working-tree scan.
- Binary-only / files too large: scan what's readable; add coverage caveat `"Secrets scan partial
  — <N> files skipped (binary/too large)"`.

## 2. What to look for

**GLOBAL TRANSCRIPT RULE — applies to EVERY command in this module:** never print a matched
line raw. Everything you run lands in the agent transcript, so every detection command uses
a **fail-closed** redacting form — if the structured truncation doesn't match (odd filename,
odd spacing), the fallback branch hard-truncates the whole record rather than passing it
through:
```bash
# ERE rules (regex contains no "(?"):
grep -rnoE '<rule regex>' . | sed -E -e 's/^([^:]+:[0-9]+:.{16}).*/\1…/' -e t -e 's/^(.{16}).*/\1…/'
# PCRE rules (regex contains "(?" — grep -E cannot run them; macOS grep has no -P).
# Put the rule in a file via a QUOTED heredoc (immune to quotes/backslashes in the
# regex), NUL-delimit the file walk, match with a GLOBAL loop (all hits per line):
REF="$(mktemp)"; cat > "$REF" <<'RE'
<rule regex>
RE
find . -type f -not -path './.git/*' -print0 | RE_FILE="$REF" xargs -0 perl -nle 'BEGIN{open F,"<",$ENV{RE_FILE};$re=<F>;chomp $re} while (/$re/g) { print "$ARGV:$.:" . substr($&,0,16) . "…" } close ARGV if eof' 2>/dev/null; rm -f "$REF"
```
Notes: fingerprints are the first **16 chars** of the match; two same-prefix keys can still
collide — dedupe is advisory, the `path:line` anchor is a finding's identity. The rule
tables Markdown-escape pipes (`\|`) — unescape to `|` before running. Never `grep -rn`
(prints the whole line, secret included), never `cat`/read a matched file raw, never paste
a matched value into any later command as a literal.

Mirror gitleaks correctly: there is **no global keyword pre-pass**. Prefix anchors run against ALL
non-excluded files; the keyword filter is per-rule and gates only the generic entropy path.

### Stage 1 — provider-prefix anchors (`provable`, NO keyword gate, run on all non-excluded files)

Each anchor is a concrete regex (prefix + charset + length + `\b`). Underscore (`sk_`, Stripe) ≠
hyphen (`sk-`, OpenAI). Stage 1 hits **skip the entropy gate** — the prefix is the confidence.

| Provider | Regex | Route |
| --- | --- | --- |
| Connection string w/ inline creds | `\b(postgres(?:ql)?\|mongodb(?:\+srv)?\|redis\|rediss\|amqp\|mysql)://[^:/@\s]+:[^@\s]+@` | provable, high |
| AWS access-key ID | `\b(AKIA\|ASIA)[0-9A-Z]{16}\b` | ID only → needs-check; +paired secret → provable |
| AWS secret key | `(?i)aws.{0,20}?(secret\|access).{0,20}?['"][0-9A-Za-z/+]{40}['"]` near an AKIA/ASIA id or `aws_secret_access_key` | provable when paired |
| Stripe secret | `\b(sk\|rk)_live_[0-9A-Za-z]{20,}` (high) · `\b(sk\|rk)_test_[0-9A-Za-z]{20,}` (real test key) | live vs test split |
| Stripe publishable | `\bpk_(live\|test)_[0-9A-Za-z]{20,}` | public → minor |
| Stripe webhook | `\bwhsec_[0-9A-Za-z]{20,}` | provable, high |
| GitHub | `\bghp_[0-9A-Za-z]{36}\b` · `gho_`·`ghu_`·`ghs_`·`ghr_` · `github_pat_[0-9A-Za-z_]{22,}` | provable, high |
| GitLab | `\bglpat-[0-9A-Za-z_\-]{20,}` | provable, high |
| Slack | `\bxox[bpars]-[0-9A-Za-z-]{10,}` · app-level `\bxapp-[0-9]-[A-Za-z0-9-]{20,}` | provable, high |
| Google API key | `\bAIza[0-9A-Za-z_\-]{35}\b` | **needs-check** (often client-visible) |
| Google OAuth | `GOCSPX-[0-9A-Za-z_\-]{20,}` · `\bya29\.[0-9A-Za-z_\-]+` | provable, high |
| OpenAI | `\bsk-[A-Za-z0-9]{20,}` · `\bsk-proj-[A-Za-z0-9_\-]{20,}` | provable, high |
| Anthropic | `\bsk-ant-[A-Za-z0-9_\-]{90,}` | provable, high |
| Supabase new (2025) | `\bsb_secret_[0-9A-Za-z]{20,}` (service-equiv) · `\bsb_publishable_[0-9A-Za-z]{20,}` (public) | `sb_secret_`=provable-fatal NO decode; `sb_publishable_`→Stage 4 |
| Supabase legacy | `\beyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+` | decode → Stage 3 |
| Twilio | `\bAC[0-9a-f]{32}\b` (SID) · `\bSK[0-9a-f]{32}\b` · auth token `(?i)twilio.{0,20}?auth.?token.{0,20}?['"][0-9a-f]{32}['"]` | provable when value present |
| SendGrid | `\bSG\.[A-Za-z0-9_\-]{22}\.[A-Za-z0-9_\-]{43}\b` | provable, high |
| npm | `\bnpm_[0-9A-Za-z]{36}\b` | provable, high |
| PyPI | `\bpypi-AgEIcHlwaS5vcmc[0-9A-Za-z_\-]{50,}` | provable, high |
| Mailgun / Postmark | `\bkey-[0-9a-f]{32}\b` · Postmark server-token UUID near `postmark` | provable when value present |
| Private keys | `-----BEGIN (RSA \|EC \|OPENSSH \|PGP \|DSA )?PRIVATE KEY-----` | provable, high |
| JWT `Bearer` / session | `(?i)authorization:\s*bearer\s+eyJ[A-Za-z0-9_\-]+\.` | decode + classify → needs-check |

Treat this as the mainstream rule set; if a value matches a recognized gitleaks/trufflehog rule,
apply it the same way (prefix + charset + length + per-rule entropy). `.npmrc` `_authToken=`,
Docker `auth`, kubeconfig `token:`, Azure conn strings are caught by the connection-string / Bearer
/ Stage 2 rules.

### Stage 2 — generic high-entropy assignment (`needs-check`, keyword-gated, capped serious)

Regex: `(?i)(api[_-]?key|secret|token|password|passwd|pwd|auth|credential)\s*[:=]\s*['"]?([^'"\s]{8,})['"]?`
(8-char floor; matches unquoted/env/YAML scalars; apply the name→value rule to YAML block scalars,
template literals, and `"""…"""` too). Then gate the value:

Compute entropy deterministically (do not eyeball). **Feed the value on stdin —
NEVER as a command-line argument** (argv lands verbatim in the shell transcript,
process listings, and shell history; stdin via a pipe from the file does not).
Anchor by the candidate's line number (from the redacted detection pass); perl
extracts every candidate VALUE on that line via the Stage-2 capture group (so a
line with several assignments evaluates each value, not the first one twice);
python prints, per value, only the **entropy number + a placeholder flag** — the
stopword/placeholder check runs here, on the full value, in the pipe, unprinted:
```bash
sed -n '<line>p' "<file>" | perl -nle 'while (/(?i)(api[_-]?key|secret|token|password|passwd|pwd|auth|credential)\s*[:=]\s*['"'"'"]?([^'"'"'"\s]{8,})/g) { print $2 }' | python3 -c '
import sys,math,collections as c,re
for s in sys.stdin.read().split():
    n=len(s) or 1
    e=round(-sum((v/n)*math.log2(v/n) for v in c.Counter(s).values()),2)
    ph=bool(re.search(r"example|test|sample|your_|changeme|dummy|xxxxx|placeholder|localhost|endpoint|client",s,re.I))
    uuid=bool(re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",s,re.I))
    hexh=bool(re.fullmatch(r"[0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{64}",s,re.I))
    kind="placeholder" if ph else "uuid" if uuid else "hexhash" if hexh else "candidate"
    print(e, kind)'
```
Verdict from the printed pair alone: `candidate` with entropy ≥3.5 → keep;
`placeholder`/`uuid`/`hexhash` → drop (all decided by the classifier IN the pipe —
never by reading the value). **Prose/identifier exclusion is a soft signal, not a
guarantee:** the ≥3.5 gate catches most prose, but a long random-looking identifier
can exceed it — this is exactly why every Stage-2 hit is capped `needs-check`/serious
(never `confirmed`, never fatal). A human verifies; the scanner's job is to surface
the suspicion with its fingerprint + location, not to prove secrecy.

YAML **block scalars** (`key: |`): the value spans the indented lines after the marker
and has no `name=value` shape — skip the perl extractor and feed the **whole block
range** through the classifier (each content line scored as one candidate):
`sed -n '<first content line>,<last content line>p' "<file>" | awk 'NF{$1=$1;print}' | python3 -c '…same classifier…'`.
Determine the block range by indentation (lines more-indented than the `key:` line).
Rare and best-effort — most real secrets are single-line assignments caught above.
(Values flow file → pipe → python; never a literal, never echoed.)
- Keep if entropy is in a token-shaped range (~≥3.5) AND it is not a UUID, a standard hex hash
  (32/40/64), a stopword/placeholder, or ordinary prose/identifier.
- **Non-entropy password path:** a short low-diversity value on a `password|passwd|pwd` name
  (e.g. `hunter2`) is still a finding (`needs-check`/serious) despite low entropy.
- **Signing/session secret literals (in scope here):** a **string literal** passed as a JWT/session
  signing secret — `jwt.sign(payload, "<literal>")`, `new JWT({ secret: "<literal>" })`,
  `cookieSession({ secret: "<literal>" })`, `SECRET_KEY = "<literal>"` — is exposed credential
  material and is caught here (the EXPOSURE). `auth` F1 owns only the orthogonal *weakness* check
  (unset/short/dictionary); a strong hardcoded signing secret is a `secrets` finding, not F1.
- Stage 2 hits are **always `needs-check`, capped `serious`** — entropy + a name proves *suspicion*,
  not secrecy or access.

### Stage 3 — decode-and-reason (service/admin vs public)

Decode is bounded (see "Decode bounds"). JWT payload is the one mandatory decode.
- `sb_secret_` → service-equivalent, **provable-fatal, no decode**.
- Legacy JWT (`eyJ…`): decode **bounded — print the role claim only, never the payload**:
  `sed -n '<line>p' "<file>" | grep -oE 'eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+' | python3 -c 'import sys,base64,json\nfor tok in sys.stdin.read().split():\n    p=tok.split(".")[1]; p += "=" * (-len(p) % 4)\n    try: print(json.loads(base64.urlsafe_b64decode(p)).get("role","<none>"))\n    except Exception: print("<undecodable>")'`
  (base64url + missing padding handled — plain `base64 -d` fails on unpadded JWT
  payloads; the token flows file → pipe → python, never pasted as a literal).
  `service_role` = high; `anon` → Stage 4. Decoding proves shape/intent, NOT signature validity/expiry/project binding → live
  validity stays `needs-check`.
- Firebase Admin SDK JSON: `"type":"service_account"` **and** `"private_key"` → exposed server
  admin material (report exposure; do NOT claim full breach — IAM may restrict). ≠ Firebase web
  config (Stage 4).

### Stage 4 — public/anon client key: detect, but DEFER the datastore verdict to `auth`

**Ownership (per SKILL.md Step 4 matrix): `auth` owns datastore authorization rules** (RLS /
Firestore / Storage / Realtime — it has the full parser, sections A/D) and emits the "rows are
world-open" verdict. **`secrets` does NOT re-parse rules and does NOT emit an open-store finding.**

What `secrets` does at this stage:
- A **public/anon client key** *value* is public-by-design → **not a `secrets` finding on its own.**
  Note it as context only.
- If that public/anon key reaches a datastore that `auth` has flagged open (A1/A3/A4/A5/D1/D2/D3),
  the verdict is **`auth`'s** — `secrets` cross-references `auth`'s finding `id` for the
  key-reachability angle, emitting no separate row.
- **`secrets` still owns the credential case:** an exposed **`service_role`/admin** key (decoded
  `role:"service_role"`, `sb_secret_`, Firebase Admin `private_key`) is exposed credential material
  → it is the §3 "Live service/admin credential material" row (`fatal`), and it is also where `auth`
  E1 cross-references. That is a *secret*, not a rule.

Net: rule openness → `auth`; key material → `secrets`; exactly one module emits per fact. The
RLS / Firestore / Storage / Realtime rule parsing lives in `auth` (sections A/D) — `secrets` does
not duplicate it.

### Stage 5 — `.env` exposure & hygiene (git plumbing, not globbing)

- Tracked `.env`: `git ls-files | grep -E '(^|/)\.env'`. If tracked, **inspect contents** by
  running the Stage 1/2 detector greps against that file **in the canonical redacting form**
  (§2 global rule) — NEVER `cat`/read the file raw; its whole point is that it is full of
  secrets. Severity derives from contents (live key inside = high; placeholder-only = minor —
  the placeholder check runs **inside the Stage-2 entropy pipe**, which sees the full value
  in memory and prints only `entropy placeholder|candidate`).
  Cite the offending line number, not file presence.
- `.gitignore` hygiene: `git check-ignore .env`. `.env*` not ignored but nothing tracked =
  preventive hygiene (`minor`), never fatal.

### Stage 6 — git-history scan (separate pass; redact)

Apply the SAME detectors to history, not a per-prefix pickaxe — and **never let raw diff
output into the transcript**. The redaction is the pipeline itself, and every sed is
**fail-closed** (unmatched records hard-truncate instead of passing through). Run BOTH
families:
```bash
# family 1 — Stage-1 provider prefixes. Fingerprint = first 16 chars + total length,
# so same-prefix keys of different lengths stay distinct; same-prefix same-length keys
# CAN collide — dedupe is advisory, treat each fingerprint as "≥1 exposure".
# ERE rules:
git log -p --all --full-history | grep -oE '<Stage-1 prefix regex>' | awk '{ print substr($0,1,16) "…len" length($0) }' | sort -u
# PCRE rules ("(?"-rules) over the log stream (self-contained heredoc REF):
REF="$(mktemp)"; cat > "$REF" <<'RE'
<Stage-1 PCRE rule regex>
RE
git log -p --all --full-history | RE_FILE="$REF" perl -nle 'BEGIN{open F,"<",$ENV{RE_FILE};$re=<F>;chomp $re} while (/$re/g) { print substr($&,0,16) . "…len" . length($&) }' | sort -u; rm -f "$REF"
# family 2 — Stage-2 generic name=value assignments (fingerprint = name + first 4 value
# chars; length varies with the name — it is a locator, not an identity; entropy-gating
# history hits is impossible without the raw value, so tag them needs-check):
git log -p --all --full-history | grep -oiE '(api[_-]?key|secret|token|password|passwd|pwd|auth|credential)[[:space:]]*[:=][[:space:]]*['"'"'"]?[^'"'"'"[:space:]]{8,}' | sed -E -e 's/^(.{0,40}[:=][[:space:]]*['"'"'"]?.{4}).*/\1…/' -e t -e 's/^(.{16}).*/\1…/' | sort -u
# which commits (safe: only the 16-char fingerprint enters argv; %s is OMITTED —
# commit subjects can themselves contain secrets):
git log --all --full-history -S '<16-char fingerprint, no …/len suffix>' --format='%h %ad' --date=short -- .
```
Rotation caveat: `-S` counts occurrence changes — a same-fingerprint rotation
(old key removed + new same-prefix key added in one commit) can escape `-S`;
the family-1 `sort -u` list is the authoritative exposure inventory.
  **No `| head`** (truncates before the matching commit). Belt-and-suspenders:
  the same two pipelines over `git log -p --all --full-history -- '.env*'`.
- These pipelines ARE the "local redacting scan" — full diff hunks must never be printed.
  Pass only fingerprint + location + sha onward — never the raw value into
  evidence/transcript. History Stage-2 hits are always `needs-check` (no entropy gate ran).
- History presence = `confirmed` exposure; current validity = `needs-check` unless current reuse in
  HEAD is also shown.

### Verification & scope controls

- **Downgrade/drop placeholders:** `example`, `test`, `sample`, `your_`, `changeme`, `dummy`,
  `xxxxx`, `placeholder`, `localhost`, `endpoint`, `client`, `AKIAIOSFODNN7EXAMPLE`. A prefix or
  `.env` path alone is NOT evidence — inspect the matched value.
- **Test / fixtures / mocks / `.example` / `.sample`:** still run Stage 1 prefix rules here, emit at
  reduced/`needs-check` severity ("live-looking key in an example file — verify it isn't real").
  Suppress only Stage 2 here. A `sk_live_`/`sb_secret_` in `.env.example` must NOT be dropped.
- **`dist/`, `build/`, vendored, `*.min.js`:** run Stage 1 high-confidence rules (deployed
  artifacts — a key bundled into shipped JS is exposed); suppress only Stage 2.
- **Lockfiles:** skip Stage 2; still run connection-string + `_authToken` rules.
- **Allow-comments** (`# gitleaks:allow`, `// pragma: allowlist secret`): rule-specific only; still
  report live-prefixed material as "suppressed by allow-comment — verify" (`needs-check`).
- **Decode bounds:** at most ONE layer, only for valid base64/hex/percent-encoded values in a
  secret-named/keyword-gated context; JWT payload is the one mandatory decode; no recursive decode
  of arbitrary high-entropy strings.

## 3. Per-tier severity table

| Finding | Hobby / Demo | Launch-ready | Scale / Commercial | Confidence |
| --- | --- | --- | --- | --- |
| Live service/admin credential material in tracked source (paired AWS secret, Stripe `sk_live_`/`whsec_`, GitHub/GitLab/npm/PyPI/Slack token, OpenAI/Anthropic, Google OAuth/`ya29.`, Twilio/SendGrid value, Supabase `sb_secret_`/`service_role` JWT, Firebase Admin `private_key`, `BEGIN … PRIVATE KEY`, connection string w/ inline password) | fatal | fatal | fatal | confirmed |
| Same credential found in git **history** (deleted from HEAD) | fatal | fatal | fatal | confirmed |
| Tracked `.env` whose **contents** include a live-prefixed/entropy-passing key | serious | fatal | fatal | confirmed |
| Tracked `.env` placeholder-only, OR `.env*` missing from `.gitignore` (none tracked) | minor | minor | minor | confirmed (hygiene) |
| Generic high-entropy secret in tracked source (no live prefix, not a stopword) | minor | serious | serious | needs-check |
| AWS access-key **ID alone** (no paired secret) | minor | serious | serious | needs-check |
| Google `AIza…` browser key (no server-side use / unsafe restriction established) | minor | minor | serious | needs-check |
| Real `sk_test_`/`rk_test_` test key (live test-mode access) | minor | minor | minor | confirmed |
| Synthetic placeholder / `EXAMPLE` / `dummy` / `your_…` | minor | minor | minor | confirmed |
| Public/anon client key + open/permissive datastore rules (RLS off, `allow: if true`, `".write": true`) | — | — | — | **owned by `auth` (sections A/D) — not a `secrets` row; cross-reference** |

**One confidence enum per finding.** The Confidence column is a single value. The *exposure* is
`confirmed` (the credential material is visible in the repo); the unverifiable riders — current
**validity** (unrotated?), whether the repo was **pushed**, live **prod-use** — are NOT a second
confidence. State them in the evidence text instead, e.g.
`"src/db.ts:7 — Supabase service_role key hardcoded (current validity unverified)"`.

Tier rule (`references/tiers.md`): highest tier any answer implies; **detected reality upgrades the
tier — only on real (non-dead) usage** of a live credential / a real `users`+`password` table (a
`sk_live_` in dead docs does NOT upgrade). An exposed service-equivalent key (`sb_secret_`,
`service_role`, admin `private_key`) is `fatal` at every tier → verdict floor `Do not launch`.

## 4. Calibrated examples

**A — service-equivalent key, two formats → fatal at every tier**
```ts
// src/lib/supabase.ts:7  (tracked) — legacy JWT
const supabase = createClient(URL, "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0...")
// src/lib/supabase.ts:8  (tracked) — new 2025 format
const admin = createClient(URL, "sb_secret_Xa9...")
```
JWT payload decodes to `{"role":"service_role"}`; `sb_secret_` is provable with no decode. →
**fatal, confidence: confirmed (exposure)** every tier — bypasses RLS, exposed on push. Say
"exposed credential material," not "confirmed breach." The `{"role":"anon"}` variant → Example C.

**B — real `sk_test_` vs. placeholder → minor**
```js
// src/checkout.js:14
const stripe = Stripe("sk_test_51HxampleAAAA...")
```
→ **minor, confirmed** every tier. A real `sk_test_` is a live test-mode key (separate it from a
synthetic `your_stripe_key`) but neither is a breach — hygiene note only. `sk_live_` → fatal.

**C — anon key present → NOT a `secrets` finding; the datastore verdict is `auth`'s**
```ts
// src/lib/supabase.ts:3
const supabase = createClient(URL, "eyJ...role:anon...")   // public by design
```
→ An `anon`/public client key is **public by design — `secrets` emits nothing for it.** Whether the
data behind it is actually exposed (RLS off, `allow: if true`, CVE-2025-48757 class) is parsed and
emitted by the **`auth`** module (sections A/D). If a public key reaches an `auth`-flagged open
datastore, `secrets` cross-references `auth`'s finding `id` for context only. Contrast with a
**`service_role`/`sb_secret_`** key in client-reachable code — *that* is exposed credential material
and IS a `secrets` finding (Example A, `fatal`).

## 5. Evidence + fix

Pinned shape: `"<path>:<line> — <desc>"` + `confidence`. Never include raw values (prefix + `…`;
conn strings = scheme + host only). History: `"git history (commit <sha>) — <desc> (current
validity unverified)"`.

Examples:
- `src/lib/supabase.ts:7 — Supabase service_role key hardcoded (decoded role:service_role)` ·
  `confidence: confirmed`
- `src/lib/supabase.ts:8 — Supabase sb_secret_ service key hardcoded (no decode needed)` ·
  `confidence: confirmed`
- `config/db.ts:4 — Postgres connection string with inline password (postgres://…@db.host)` ·
  `confidence: confirmed`
- `.env:1 — tracked .env contains a live-prefixed key (sk_live_…)` · `confidence: confirmed`

(Open-datastore evidence like `firestore.rules:5 — allow read, write: if true` or
`migrations/*.sql — RLS off` is emitted by the **`auth`** module, not `secrets` — `auth` owns the
datastore-rule verdict. `secrets` cross-references it only for the key-exposure angle.)

Fixes (phrased at Q5 comm-level):
- **Service/admin key (senior):** "Remove the hardcoded key; load from `process.env`. Rotate it now
  (the committed value is burned). Purge from git history (`git filter-repo`/BFG) — deleting the
  file doesn't unleak it."
- **Service/admin key (non-technical):** "This is a master password to your whole backend, written
  in your code. 1) In your dashboard, make a new key and delete this one. 2) Tell your AI tool:
  'move this key into an environment variable and remove it from the code.' 3) Ask it to remove the
  key from old versions (git history) too."
- **Connection string w/ password:** "Your database URL has the password baked into it, in code.
  Move the URL to an environment variable and change the database password — the old one is exposed."
- **Committed `.env` (real key inside):** "`git rm --cached .env`, add `.env*` to `.gitignore`, and
  rotate everything inside — a pushed `.env` is already leaked."
- **`.env` hygiene only:** "Add `.env*` to `.gitignore` so you don't accidentally commit secrets
  later. Nothing is leaked yet — this is prevention."
- **`anon`/public key (the open-data fix belongs to the `auth` report):** "Your Supabase `anon` key
  is meant to be public — that's fine on its own. Whether your data is actually exposed (Row Level
  Security off, or `allow: if true` rules) is covered in the access-control section of this report
  (the `auth` checks)." The concrete RLS / Firestore fix wording is provided by the `auth` module,
  which owns the datastore-rule verdict.
