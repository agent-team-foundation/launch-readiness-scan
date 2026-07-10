# launch-readiness-scan

> **Roast My Repo** — the vibecode security scanner. A pre-launch **production-readiness & security
> scan** for vibe-coded projects. It tells you how far a project is from safe-to-launch — with
> `file:line` evidence, not vibes — and what to fix first.

<p align="center">
  <a href="https://first-tree.ai/production-scan">
    <img src="docs/og-scan.png" alt="Roast My Repo — Get secured before the internet does. The vibecode security scanner. Free. Fable 5." width="820">
  </a>
</p>

<p align="center">
  <strong><a href="https://first-tree.ai/production-scan">▶ Run it — paste a public repo at first-tree.ai/production-scan</a></strong><br>
  See your score in ~30 seconds. Free. No install.
</p>

This repo is the **skill behind the First Tree production-scan trial**. Users reach it from the
[first-tree.ai/production-scan](https://first-tree.ai/production-scan) landing page: paste a public
GitHub repo, and the First Tree trial agent clones this repo and runs the `production-scan` skill
against the code you connected. It is not a self-install tool — there is no separate standalone
product to set up.

## Try it

**→ [first-tree.ai/production-scan](https://first-tree.ai/production-scan)**

Paste a public GitHub repo URL, pick your report language, and you get a scored launch verdict —
0–100 per dimension, blockers roasted, fixes copy-pasteable — in about 30 seconds. Free. Nothing to
install. The scan runs online in a First Tree trial agent; this repo is what that agent runs.

## What it does

1. **Picks a language** — asks once what language you want the report in (中文 / English /
   日本語 / …); all the human prose comes out in that language.
2. **Infers the audit tier** from the code — no questionnaire. It defaults to **Launch-ready**
   and lets hard signals (a Stripe key, a users/password table) move it, then states the tier was
   inferred and lets you correct it in one line if the guess is wrong.
3. **Detects** what the project actually is and audits only the **applicable** verticals — no
   fixed checklist, no inventing an auth finding for a static site.
4. **Judges** each finding `fatal / serious / minor / pass` by per-tier rules, then maps findings
   to a verdict with a deterministic decision function (repeatable, not a vibe score).
5. **Produces a report** — a savage, screenshot-worthy scorecard (0–100 scores per dimension
   and overall — numbers, never letter grades — with the blockers roasted) whose **fix
   instructions stay dead-serious and copy-pasteable** — plus a machine-readable
   `scan-report.json` contract. On the closing prompt it can also **file a GitHub issue per
   blocker** in the scanned repo (opt-in — never automatic). The roast is full r/RoastMe register — it goes at the builder and
   the code both (their choices, habits, AI-slop-vs-古法 tells, and the launch-day disaster
   they're walking into), always earned by a real `file:line` finding, never a cheap insult.

## The three audit tiers

| Tier | Roughly | Bar |
| --- | --- | --- |
| **Hobby / Demo** | <10 users, no real data, not charging | Don't leak secrets, don't crash on the happy path |
| **Launch-ready** | hundreds of users, or handles real data, or about to launch | No exposed secrets, no open data, inputs validated, prod/dev split |
| **Scale / Commercial** | thousands+ users, or charging money, or live at size | Launch-ready + won't fall over under load + you'll know when it breaks |

The scanner infers the tier from the code (it doesn't ask): it defaults to Launch-ready and takes the
**highest** tier the detected signals imply — real payment handling or thousands of users push it to
Scale. The report says the tier was inferred and lets you correct it in one line.

## How it's used

You don't install this yourself. From the [first-tree.ai/production-scan](https://first-tree.ai/production-scan)
landing page you connect a repo; First Tree spins up a trial agent that clones this repo, runs the
`production-scan` skill against your code, and posts the report back in the chat. The skill asks one
thing — your report language — then infers the audit tier from the code, runs the applicable audits,
and produces the scored verdict — then offers to file issues or hand the findings to a First Tree team to fix.

The skill is authored in [Claude Code](https://claude.com/claude-code) skill format
(`.claude/skills/production-scan/`); the trial runtime clones and follows it. Changes to the scan
behavior live in `SKILL.md` and `references/` here — a push to the default branch is what every
trial picks up next, so this repo stays the single source of truth for the scan.

## Layout

```
.claude/skills/production-scan/
  SKILL.md            # the meta skill: calibration, tier logic, run flow, judge model, report
  references/
    _TEMPLATE.md      # the 5-section contract every vertical module follows
    tiers.md          # the 3 tiers + selection rule
    secrets.md        # per-vertical audit rules (applies-when · look-for · severity · examples · fix)
    auth.md           # also owns datastore authorization rules (RLS / Firestore / Storage)
    input-data-safety.md
    error-handling.md
    tests.md
    observability.md
    deploy-config.md  # owns CORS / debug-mode / source-maps / security headers
    performance.md
    rate-limiting.md  # the #1 vibe-coded miss — unthrottled auth/OTP/LLM endpoints
    ai-integration.md # AI-provider key exposure, spend caps, prompt injection, unsafe output
    mobile.md         # RN/Expo/native — token storage, bundled secrets, deep-link validation
docs/
  ONBOARDING.md       # how the scan runs + reading the report
  DESIGN.md           # full design doc (rationale, decisions, adversarial-review fixes)
  REVIEWS.md          # the dual-review trail (Codex + Claude), how the skill was hardened
  example-report.md   # a full sample report (English) — what a user gets back
  example-report-zh.md # the same report in 中文
  verticals/          # per-vertical design docs
```

Each finding maps to exactly **one** display dimension (no double-counting) — see the closed
id-prefix → dimension table in [`SKILL.md`](.claude/skills/production-scan/SKILL.md) Step 2.4
and the cross-module ownership matrix in Step 4.

## What a report looks like

See a full sample verdict — scores, roasted blockers, and copy-pasteable fixes — in
[`docs/example-report.md`](docs/example-report.md) (English) or
[`docs/example-report-zh.md`](docs/example-report-zh.md) (中文).

## Design & review

- [`docs/DESIGN.md`](docs/DESIGN.md) — why single-agent + reference modules (not multi-agent
  fan-out), the calibration→tier mapping, the findings→verdict decision function, the
  statically-provable vs. inferred honesty rule, and the report-artifact format.
- [`docs/REVIEWS.md`](docs/REVIEWS.md) — every vertical was researched (vs OSS prior art),
  designed, and **dual-reviewed by Codex + Claude**; the orchestrator was hardened over 10
  adversarial Codex rounds (final verdict: ship).

## Status

**Live.** The scanner is running behind [first-tree.ai/production-scan](https://first-tree.ai/production-scan).
All 11 vertical modules + the meta orchestrator are built and reviewed. The eight
original verticals were dual-reviewed (Codex + Claude, see [`docs/REVIEWS.md`](docs/REVIEWS.md));
rate-limiting, ai-integration, and mobile were added later, and the whole skill was re-hardened
across a further multi-round dual audit (2026-07).
