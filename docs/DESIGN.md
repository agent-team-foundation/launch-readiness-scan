# Production Scanner Skill — design doc

Status: SHIPPED — built + reviewed. SKILL.md is the runtime authority; where this doc and SKILL.md
differ on a detail, **SKILL.md wins** (this doc captures original rationale, not the current contract).
Date: 2026-06-26 (rationale), last reconciled 2026-07 after the launch-readiness dual audit.
Author: keyitan + Claude

> **Drift note (2026-07):** since this doc was written the skill gained 3 verticals (rate-limiting,
> ai-integration, mobile → 11 total), replaced letter grades with **0–100 numeric scores**, replaced
> the 5th calibration question / `comm_level` with a fixed **4-question** calibration, and now
> POSTs the report to a hosted page on first-tree.ai (Redis-backed) with **no local fallback**.
> Passages below describing letter grades, `comm_level`/Q5, a local-fallback HTML report, or an
> 8-vertical set are **historical** —
> defer to SKILL.md.

## What we're building

A **meta skill** that runs the production-readiness audit flow end-to-end for a vibe-coded
project and produces a scored report. The meta skill owns the *logic and system prompt* — how
to calibrate, what to audit, how to judge pass, how to write the report. The per-vertical audit
rules live as **reference modules** the meta reads, not as separate running agents.

This is the LOCAL Claude Code skill behind the production-scan landing page (after
connect-computer). The landing page + report UX are already built; this doc is only the skill.

## Design decisions (locked with the user)

1. **Architecture = single agent + per-vertical reference modules** (option B), NOT multi-agent
   fan-out. Reasons: it's a one-shot, user-is-waiting local scan; one read of the repo is shared
   across all verticals; cheaper, simpler, easier to debug; "meta + sub-skill per vertical" is
   honored as `SKILL.md` (flow/judge/report) + `references/<vertical>.md` (rules per axis). Can
   later upgrade an individual heavy vertical to a dispatched agent if quality demands it.
2. **No over-design / no fixed checklist.** Not every project has auth or a database. The skill
   first detects what the project ACTUALLY is, then audits only applicable verticals. Write the
   **logic + judgment rules**, not a rigid enumeration. (Per CLAUDE.md "rules over enumeration".)
3. **Pass = judgment rules, not a dead score formula.** The md states what counts as
   fatal/serious/minor and what counts as pass; the model judges against the project's reality.
   Fatal items (e.g. exposed secret) still hard-cap the outcome.
4. **Calibrate up front by ASKING the user.** Engagement + tells us their goal + tells us what
   LEVEL to audit to. Five calibration questions, asked 2-3 at a time, map to **three audit
   tiers**.

## Calibration — the 5 questions (asked before the scan)

Asked via AskUserQuestion, 2-3 at a time, short (per CLAUDE.md). Answers produce TWO things:
an **audit tier** (how strict, what's in scope) and a **communication level** (how to phrase
the report). Also: the answers are user-profile data worth capturing.

Batch 1 (most determines the tier):
1. **Expected user scale** — under ~10 (demo) / hundreds (beta) / thousands–millions (public).
   The single biggest lever: decides how strict performance / scalability / rate-limiting /
   caching are, or whether they're skipped entirely.
2. **Handles real user data?** — none / emails+passwords / payments / PII. Decides whether
   security & data-safety are life-or-death vs. relaxed (a no-data tool can score very differently).
3. **Launch stage + urgency** — still building / preparing to launch / already live (firefighting).
   Decides report voice: "pre-launch checklist" vs "already-live, fix now".

Batch 2:
4. **Project type / does it make money** — personal / side-project / startup; commercial &
   charging? Decides whether compliance / reliability matter enough to include.
5. **Your engineering level** — non-technical vibe-coder / writes some code / senior engineer.
   TWO uses: (a) captured as user-profile data; (b) sets the **communication level** — senior →
   report and follow-ups can be technical (file:line, CVE, exact fix); non-technical → explain
   in plain language at their level ("anyone can currently read your database" not "RLS is off").

If an answer is skipped, infer a conservative default from the code and say so. **Minimum
viable calibration (C9):** Q1 (scale) + Q2 (data) alone are enough to pick a tier; if the user
answers Batch 1 and bails, run at the inferred tier rather than blocking. Q3-Q5 only refine
voice/scope.

## The three audit tiers

User answers (mainly scale + data + money) map to one tier. Each tier defines WHICH verticals
are in scope and HOW STRICT pass is. The model still judges each item by the rules; the tier
sets the bar.

| Tier | Triggered by | In scope | Bar for "pass" |
| --- | --- | --- | --- |
| **Hobby / Demo** | <10 users, no real user data, not charging, "still building" | Secrets only is hard-required; everything else advisory | Don't leak secrets; don't crash on the happy path. Performance/scale/observability = skipped or "nice to have". |
| **Launch-ready** | hundreds of users OR handles real user data OR preparing to launch | Secrets + Auth/access + Input/data safety + basic Error handling + basic Deploy/config. Tests/observability advisory. | No exposed secrets, no open data, inputs validated, no obvious crash paths, prod/dev config split. This is the default tier. |
| **Scale / Commercial** | thousands+ users OR charging money OR already live at size | All of Launch-ready PLUS performance/scalability, observability (error tracking + logging), reliability (error handling depth), and compliance flags if charging | Everything in Launch-ready solid, plus it won't fall over under load and you'll know when it breaks. |

Tier selection rule: take the **highest** tier any answer implies (handles payments → at least
Launch-ready even if "10 users"). State the chosen tier in the report so the user sees the bar
they're being judged against.

## Verticals (audit areas) — adaptive, not fixed

The skill detects what the project has, then audits only the **applicable** verticals. Each is a
reference module: `references/<vertical>.md` with (a) when it applies, (b) what to look for, (c)
judgment rules for fatal/serious/minor/pass, (d) evidence format. Candidate verticals:

- **Secrets & credentials** — always applies. Fatal: hardcoded keys, committed `.env`, secrets
  in git history. (Static: regex + entropy + .gitignore + history.)
- **Auth & access control** — applies IF the project has a backend / DB / user accounts. Skip
  for a static site with no backend. Fatal: public DB, no row-level security, unauth endpoints.
- **Input & data safety** — applies IF it takes user input / has a backend. Serious: SQLi/XSS,
  no validation, PII in plaintext logs, no rate limiting (weight by tier).
- **Error handling & reliability** — applies broadly. Minor→serious by tier: unhandled async,
  no error boundary, crashes on edge cases.
- **Tests & verification** — applies broadly, advisory below Scale tier. Presence of tests / CI.
- **Observability** — applies at Launch-ready+ if there's a backend. Error tracking, logging,
  health check. Advisory below Scale.
- **Deploy & config** — applies if it deploys. prod/dev split, debug off in prod, no hardcoded
  config, build step.
- **Performance & scale** — applies ONLY at Scale tier (or if user said thousands+). N+1, no
  caching, unindexed FKs. Explicitly skipped for Hobby/Demo.

Detection signals (how to know which apply): presence of a backend framework, DB client
(supabase/firebase/prisma/pg/mongo), API routes, auth libs, package manifest, deploy config.
Each module starts with an "applies when" gate so irrelevant verticals are cleanly skipped (and
the report says "N/A — no backend detected" rather than inventing a finding).

**Detection precedence (C3 fix):** a signal counts only if the dependency is **imported AND
used** (referenced in non-dead code), not merely present in the manifest. When ambiguous (import
present, usage unclear), the vertical **applies** and the finding is marked `needs-check` — bias
toward auditing, never toward silently skipping a real risk.

### Required contract for every `references/<vertical>.md` (C1 + C10 fix)

Each module MUST contain, in this order:
1. **Applies when:** the detection gate (and the explicit "N/A — <reason>" wording when it
   doesn't apply).
2. **What to look for:** the concrete signals/patterns, each tagged `provable` or `needs-check`.
3. **Per-tier severity table:** rows = finding type, columns = Hobby / Launch-ready / Scale.
4. **2-3 calibrated examples:** a short code snippet → its classification → one-line why. These
   anchor the model so severity is repeatable, not vibes. (This is the single highest-leverage
   content per the review.)
5. **Evidence + fix:** the `file:line — what` evidence and the one-line fix, at the user's level.

## Judgment & pass model (rules, not a score formula)

Each applicable vertical yields findings classified **fatal / serious / minor / pass**, by the
module's rules (see "per-tier severity tables" below), judged against the project's reality and
the chosen tier.

### Findings → verdict (the decision function — C2 fix)

This is a deterministic mapping, NOT model discretion:

- **any fatal** → **Do not launch**
- else **any serious** → at most **Not yet**
- else **only minors** → **Almost there**
- else (no fatal/serious/minor in scope) → **Ready to launch**

"At most" means a worse band can't be escaped by good work elsewhere; it can't be improved past
that ceiling. Two runs of the same repo at the same tier must yield the same band — that's the
point of making this a table, not a vibe.

### Per-tier severity tables (the tier→bar mechanism — C1 fix)

The tier does NOT just decide which sections appear; it decides how hard each finding is judged.
Every `references/<vertical>.md` MUST contain a table: rows = finding type, columns =
Hobby / Launch-ready / Scale, cells = fatal / serious / minor / N-A. Example (input-data-safety):

| Finding | Hobby | Launch-ready | Scale |
| --- | --- | --- | --- |
| No input validation on a write endpoint | minor | serious | serious |
| SQL built by string concat (SQLi) | serious | fatal | fatal |
| No rate limiting | N-A | minor | serious |
| PII written to plaintext logs | serious | fatal | fatal |

Without these tables the tiers are decorative. They are the highest-leverage content in the skill.

### Statically provable vs. inferred (the honesty rule — C13 fix)

Many "fatal" conditions cannot be confirmed from a static repo read:
- **Provable from the repo:** hardcoded secret in tracked files, committed `.env`, SQL string
  concat, missing input validation, no test files, debug flag in prod config, N+1 query pattern.
- **Inferred / needs runtime or a dashboard:** Supabase/Firebase RLS actually being off (policy
  lives in the DB, not always the repo), an endpoint being truly unauthenticated (dynamic
  middleware wiring), secrets in git **history** (needs a separate `git log -p` pass, not the
  shared single read).

Rule: a finding may be classified **fatal (and thus hard-cap)** ONLY if it is **statically
provable**. Inferred risks are reported as **"likely / couldn't verify — check X"** and may at
most be **serious**, never a silent hard-cap. The report labels each finding `confirmed` vs
`needs-check`. (This also means the secrets-history scan is an explicit separate step in the run
flow, not part of the "one read".)

### Calibration ⇄ detection conflict (C4 fix)

If the user's answer is softer than the code's reality, **detected reality wins and upgrades the
tier.** E.g. user says "no real user data" but a `users` table with a `password` column or a
Stripe key is found → bump to at least Launch-ready and say so in the report ("You said no user
data, but I found X — judging at Launch-ready"). Never audit below what the code clearly does.

### Carried-over invariants

- **Evidence or it doesn't count:** every finding cites real `file:line`. Never invent; if a
  vertical can't be assessed, mark N/A with the reason, don't guess.
- The verdict means "safe to launch at YOUR stated level", not "nice code".

## Communication level (from Q5)

The findings are the same; the *wording* adapts:
- **Senior engineer:** technical — file:line, the actual vuln class, exact fix, can reference
  CVEs / config keys. Terse.
- **Writes some code:** technical but explained — name the issue and show the fix, light on jargon.
- **Non-technical vibe-coder:** plain language — "right now anyone on the internet can read every
  row in your database" + "here's the one thing to click/ask to fix it". No unexplained acronyms.

The skill picks the register from Q5 and writes the whole report (and any follow-up) in it.

## Evidence schema (pinned once — C11 fix)

Every finding — in the JSON artifact AND in the human report — uses the identical shape:
`"<path>:<line> — <one-line description>"`, plus a `confidence: confirmed | needs-check` flag
(from the provable-vs-inferred rule). SKILL.md defines this once; every module and both
renderings reuse it verbatim so they never drift.

## Report shape

In order:
1. **Verdict + tier:** "Not yet — judged at Launch-ready level" (so the bar is explicit).
2. **If hard-capped:** one line stating the cap and why.
3. **Must-fix before launch:** the fatal/serious items, each with evidence + a one-line fix,
   phrased at the user's communication level.
4. **By vertical:** each applicable vertical with its verdict + top finding + evidence; skipped
   verticals shown as "N/A — <why>" so the user sees what wasn't relevant.
5. **Next step:** offer the fix (the product's fix flow) — do not auto-apply here; fixing is a
   separate, user-initiated action.

## Artifact output — the report as a produced file (C14)

"Report shape" above is the *content*. This section is the *artifact*: what the skill writes to
disk, in what format, where, and what's shareable. One scan produces **two representations of
one finding set** — same data, two consumers — never re-derived independently (the JSON is the
single source; the Markdown is a rendering of it).

### 1. `scan-report.json` — the contract (machine source of truth)

> *Historical shape — see the drift note at the top.* The current contract stores a **closed
> 8-entry `dimensions[]`** array (`key / name / status / n_a_reason / score / barb / findings`)
> plus a top-level `score` and a `mustfix[]` array; the `verticals[]`/`comm_level` shape shown
> below is the original design. Defer to SKILL.md's `scan-report.json` schema.

The canonical artifact. Everything else renders from it. Written to the scanned repo at
`.production-scan/<ISO-date>-scan-report.json` (timestamped so re-scans don't clobber; a
`latest.json` symlink/copy points at the newest). Schema:

```jsonc
{
  "version": "1",
  "scanned_at": "2026-06-26T19:30:00Z",     // stamped by the skill, not hardcoded
  "repo": "<slug>",
  "tier": "Launch-ready",                     // the tier judged against
  "tier_source": "calibration | upgraded-by-detection",  // C4 honesty
  "verdict": "Not yet",                       // Ready | Almost there | Not yet | Do not launch
  "verdict_reason": "1 serious finding in auth",
  "calibration": { "scale": "...", "data": "...", "stage": "...",
                   "type": "...", "eng_level": "..." },   // captured answers (profile data)
  "comm_level": "non-technical",              // drives report wording (Q5)
  "verticals": [
    { "key": "secrets", "status": "pass | fail | n/a",
      "n_a_reason": null,
      "findings": [
        { "id": "secrets-1", "severity": "fatal",        // fatal|serious|minor
          "confidence": "confirmed | needs-check",         // C13
          "evidence": "src/db.ts:12 — Supabase service key hardcoded",  // C11 schema, verbatim
          "rule": "Never ship a service key in tracked source",
          "fix": "Move it to an env var and rotate the key" } ] }
  ],
  "summary": { "fatal": 1, "serious": 1, "minor": 3, "n_a": 2 }
}
```

Each `verticals[].findings[]` object carries everything a finding needs (`id / severity /
confidence / evidence / rule / fix`; `vertical` is the parent `key`, not repeated per finding) so
any downstream consumer reads it directly, with no second classification pass. The evidence string is the pinned C11 schema verbatim; `confidence` is the
C13 flag. This is why JSON is the contract: the human report and the frontend card both read
these same objects rather than re-deriving anything.

### 2. `scan-report.md` — the human copy (lives in the repo)

A rendered-from-JSON Markdown file written next to the JSON
(`.production-scan/<ISO-date>-scan-report.md`), following "Report shape" exactly, phrased at
`comm_level`. This is what the vibe-coder opens in their editor / reads in the terminal — they
get a durable, re-readable copy in their own repo, not just terminal scrollback. The skill also
prints this same content inline as its turn output (the file is the persisted form of what it
says).

### The frontend card — rendered, not stored by the skill

*(Historical — see the drift note at the top; SKILL.md is current.)* The landing-page report UI
consumes the POSTed API payload. Current behavior: the skill emits `scan-report.json` + markdown,
and POSTs the report to the hosted page on `https://first-tree.ai` (Redis-backed). There is **no
local HTML fallback** — the scan runs in a sandbox the user can't reach, so on POST failure the
hosted link is simply unavailable (honest upload-failed line). Scores are **0–100 numbers, not
letter grades.** Mapping:
`verdict`+`tier` → the headline band; `summary` counts → the dimension cards; `findings` →
the expandable must-fix rows. This keeps one rendering authority (the frontend owns the visual,
the skill owns the data) so the card and the Markdown can never disagree — both are JSON renders.

### Destinations (where each lands) & shareability

| Artifact | Destination | Consumer | Shareable? |
| --- | --- | --- | --- |
| `scan-report.json` | repo `.production-scan/` | frontend card, fix flow, re-scan diff | yes — it's the export; copy/commit it |
| `scan-report.md` | repo `.production-scan/` | human (editor/terminal), PR comment | yes — paste anywhere, it's plain MD |
| frontend card | rendered from JSON, not persisted by skill | the user in-browser at scan time | via the product's own share, not the skill |

Rules:
- **`.production-scan/` must be git-ignorable.** The JSON/MD carry bounded evidence (`file:line —
  desc`) but NEVER raw secret values or full file contents. Add `.production-scan/` to
  `.gitignore` by default; the user opts in to committing a report.
- **Re-scan diff:** keeping timestamped JSON lets a later scan say "fixed 2, 1 new since
  <date>" by diffing against the previous `scan-report.json` — the retained-history payoff of a
  file artifact over ephemeral output.
- **The JSON is the only thing the fix flow and re-scan read** — neither parses the Markdown.
  Markdown is a leaf (human-only); JSON is the root.

## File structure

```
.claude/skills/production-scan/
  SKILL.md                      # meta: calibration Qs, tier logic, run flow, judge model,
                                #       report shape, communication level, artifact output
  references/
    tiers.md                    # the 3 audit tiers + selection rule (detail)
    secrets.md                  # per-vertical: applies-when, look-for, judge rules, evidence
    auth.md
    input-data-safety.md
    error-handling.md
    tests.md
    observability.md
    deploy-config.md
    performance.md
```

SKILL.md stays lean (flow + judgment + report); each vertical's detail lives in its module so
they iterate independently. This is the "meta + sub-skill per vertical" the user asked for,
realized as reference modules (not running agents) for v1.

The skill *writes* to the scanned repo (not its own dir): `.production-scan/<ISO>-scan-report.json`
+ `.md` + a `latest.json` (see Artifact output). That dir is gitignored by default.

### Module template (enforces the contract — review follow-up)

To stop the 8 modules from drifting, ship a `references/_TEMPLATE.md` with the 5 required
sections (applies-when · what-to-look-for [provable/needs-check] · per-tier severity table ·
2-3 calibrated examples · evidence+fix) as fill-in headings. Every vertical is a copy of the
template. A one-line check (each `references/<vertical>.md` contains all 5 headings) can later
be a pre-commit/CI guard so a module can't ship missing its severity table or examples.

## Out of scope for v1 (deliberately)

- Multi-agent fan-out (can upgrade a heavy vertical later if quality needs it).
- The fix flow (separate, user-initiated).
- Accessibility / legal / analytics / SEO in the core verdict (optional "polish" note only).
- The Tier-1 no-signup teaser scan — the landing page handles capture; the skill is the deep
  (Tier-2) scan. (Teaser can reuse a subset of modules later.)

## Open questions for review

- Is "three tiers" the right granularity, or do payments/compliance need a 4th (regulated) tier?
- Should the calibration answers be persisted for re-scans, so a re-scan doesn't re-ask? —
  ANSWERED: they're stored in `scan-report.json.calibration`, so a re-scan reads the last answers
  and offers "same as last time?" instead of re-asking.
- Performance vertical at Scale tier needs runtime signals it may not get from static read —
  flag what's genuinely detectable vs. what needs the app running.
