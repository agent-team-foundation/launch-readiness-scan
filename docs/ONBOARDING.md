# The production-scan — how it runs & how to read the report

This is the `production-scan` skill behind the [first-tree.ai](https://first-tree.ai) production-scan
landing page. You don't install or run it yourself: from the landing page you connect a repo, and the
First Tree trial agent clones this repo and runs the skill against your code, then posts the report
back in the chat. This guide explains what the scan does and how to read what it produces.

> Scope note: this covers the *scanner skill* only. The surface around it — sign-in, connect-repo,
> the rendered report card — is a separate concern and is not covered here.

---

## How it runs

The scan is **static** — it reads files, it never runs your project, so it needs no build, no DB
connection, and no secrets. The trial agent clones this repo, follows `SKILL.md`, reads the repo you
connected, and produces the report. There is nothing to set up on your side.

## What happens in a scan

1. **Language.** First you're asked what language to write the report in (中文 / English /
   日本語 / …). All the human prose comes out in that language; the technical surface
   (`file:line`, code, dimension names) stays English.
2. **Calibration (4 short questions).** You'll be asked, in two small batches:
   - *Expected user scale* — under ~10 / hundreds / thousands+
   - *Handles real user data?* — none / emails+passwords / payments / PII
   - *Launch stage* — still building / preparing to launch / already live
   - *(then)* project type / charging money
   You can stop after the first batch — questions 1–2 alone pick a valid tier. (The report's
   voice doesn't depend on your answers — every report is written in the same savage voice.)
3. **Tier selected.** Your answers map to **Hobby/Demo**, **Launch-ready** (default), or
   **Scale/Commercial** — and if the code is riskier than your answers (e.g. a `users`+`password`
   table you didn't mention), the scan upgrades the tier and says so.
4. **Detect + audit.** It detects which of the 11 verticals actually apply (a static site won't get
   an auth finding) and runs only those, collecting `file:line` evidence.
5. **Verdict + report.** A deterministic verdict — **Ready to launch / Almost there / Not yet / Do
   not launch** — rendered as a savage, screenshot-worthy scorecard (the blockers roasted, the
   *fixes* kept dead-serious and copy-pasteable), and published as a shareable page. **Nothing is
   written to your repo automatically** — a closing prompt asks what to do next (see below).

## What the scan produces

- **The chat report** — the savage scorecard, in your chosen language: the verdict card, the
  8-dimension 0–100 breakdown, and a must-fix card per blocker (`Evidence` / `Root cause` /
  `The fix` / `Verify`).
- **A shareable hosted page** — a self-contained report at `report.first-tree.ai/<key>.html`. The
  link expires after 7 days, and nobody sees it unless you share it.
- **A machine-readable `scan-report.json`** — the source of truth the report is rendered from, and
  the handoff artifact if you choose to fix the findings with a First Tree team (below).

The scan carries **bounded evidence only** (`file:line — description`) — never raw secret values.

## Reading the verdict

The verdict means **"safe to launch at YOUR stated tier,"** not "nice code." How findings map to it
is a fixed table, not a vibe (same repo + same tier ⇒ same verdict):

- any **fatal** → **Do not launch**
- else any **serious** → at most **Not yet**
- else only **minors** → **Almost there**
- else → **Ready to launch**

Two honesty rules to know when reading findings:

- **`confirmed` vs `needs-check`.** Only statically-**confirmed** findings can be `fatal`. Anything
  that needs runtime or a dashboard to verify (e.g. whether Row Level Security is actually on in
  your Supabase project) is `needs-check`, phrased as *"likely / couldn't verify — check X,"* and
  capped at `serious`.
- **One owner per fact.** Each issue is reported by exactly one module (e.g. an exposed
  `service_role` key is a `secrets` finding; an open Firestore rule is an `auth` finding) — so the
  same problem is never double-counted.

If the scan reports **"everything is N/A,"** that's expected for a tiny static site with no backend —
only `secrets` always applies. The report lists what was skipped and why.

## After the report — what next

The scan **reports; it never edits your code.** After the report, a closing prompt asks what you want
to do with the findings — pick any that apply:

- **File GitHub issues** — opt-in: one issue per blocker, filed in your repo (public repos only).
- **Fix these → build your First Tree team** — spin up your own First Tree team whose agent works
  through every fix and tracks them, using the report's `The fix` / `Verify` blocks as the spec.
  This trial agent does not fix your repo itself.
- **Neither** — just keep the report.

Nothing is filed or changed unless you opt in.

See [`DESIGN.md`](DESIGN.md) for the full rationale and [`REVIEWS.md`](REVIEWS.md) for how the skill
was reviewed.
