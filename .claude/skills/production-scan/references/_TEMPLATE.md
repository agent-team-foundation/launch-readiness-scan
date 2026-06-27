# Vertical module template — the contract

Every `references/<vertical>.md` is a copy of this file with the five sections filled in,
**in this order**. SKILL.md reads exactly these sections; a module missing any of them is
broken. Keep prose tight — these are rules the model executes, not an essay.

The evidence string format is pinned once in SKILL.md and reused verbatim everywhere:
`"<path>:<line> — <one-line description>"`, plus a `confidence: confirmed | needs-check` flag.

---

## 1. Applies when

The detection gate. State the concrete signals that make this vertical relevant, and the
**exact "N/A — <reason>" wording** to emit when it doesn't apply (so the report shows what was
skipped and why, instead of inventing a finding).

A signal counts only if the dependency is **imported AND used** (referenced in non-dead code),
not merely present in a manifest. When ambiguous (import present, usage unclear), the vertical
**applies** and findings are marked `needs-check` — bias toward auditing, never toward silently
skipping a real risk.

> Example wording: `Applies when: a backend framework / DB client / API route handler is present
> and used. N/A — "No backend or data layer detected; <vertical> not applicable."`

## 2. What to look for

The concrete signals and patterns to search for. **Tag each one `provable` or `needs-check`:**

- `provable` — confirmable from a static repo read (Grep/Glob/Read). May be classified up to
  `fatal`.
- `needs-check` — requires runtime, a dashboard, or config that lives outside the repo (e.g. a
  Supabase RLS policy). Reported as "likely / couldn't verify — check X"; **never a silent
  hard-cap**, capped at `serious`.

List the search method for each (regex, file presence, AST/usage pattern) so the run is
mechanical, not vibes.

## 3. Per-tier severity table

Rows = finding type. Columns = the three tiers. Cells = `fatal | serious | minor | N-A`. This is
the mechanism that makes the tier change *how hard each finding is judged*, not just which
sections appear. **Without this table the tiers are decorative — it is the highest-leverage
content in the module.**

| Finding | Hobby / Demo | Launch-ready | Scale / Commercial |
| --- | --- | --- | --- |
| <finding type 1> | minor | serious | serious |
| <finding type 2> | serious | fatal | fatal |

## 4. Calibrated examples (2–3)

Short anchors so severity is repeatable across runs. Each: a code snippet → its classification
(at which tier) → one-line why. These pin the model's judgment.

> Example:
> ```ts
> const key = "sk_live_51H..."   // tracked file
> ```
> → **fatal** at every tier · a live secret in tracked source is exposed the moment the repo is
> shared or pushed.

## 5. Evidence + fix

How to cite evidence (the pinned `"<path>:<line> — <desc>"` shape) and the one-line fix for each
finding type, written at the user's communication level (set from Q5: senior → technical /
file:line / exact fix; non-technical → plain language, no unexplained acronyms).
