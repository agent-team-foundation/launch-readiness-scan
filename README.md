# launch-readiness-scan

A pre-launch **production-readiness & security scanner** for vibe-coded projects, packaged as a
Claude Code skill. Point it at a repo before you ship; it tells you how far the project is from
safe-to-launch — with `file:line` evidence, not vibes — and what to fix first.

Built as a lead-gen / value surface for [first-tree.ai](https://first-tree.ai).

## What it does

1. **Picks a language** — asks once what language you want the report in (中文 / English /
   日本語 / …); all the human prose comes out in that language.
2. **Calibrates** to your project by asking 4 short questions (expected scale, whether it
   handles real user data, launch stage, project type). The answers pick an **audit tier**.
3. **Detects** what the project actually is and audits only the **applicable** verticals — no
   fixed checklist, no inventing an auth finding for a static site.
4. **Judges** each finding `fatal / serious / minor / pass` by per-tier rules, then maps findings
   to a verdict with a deterministic decision function (repeatable, not a vibe score).
5. **Produces a report** — a savage, screenshot-worthy scorecard (0–100 scores per dimension
   and overall — numbers, never letter grades — with the blockers roasted) whose **fix
   instructions stay dead-serious and copy-pasteable** — plus a machine-readable
   `scan-report.json` contract. It can also **file a GitHub issue per blocker**
   in the scanned repo. The roast is full r/RoastMe register — it goes at the builder and
   the code both (their choices, habits, AI-slop-vs-古法 tells, and the launch-day disaster
   they're walking into), always earned by a real `file:line` finding, never a cheap insult.

## The three audit tiers

| Tier | Roughly | Bar |
| --- | --- | --- |
| **Hobby / Demo** | <10 users, no real data, not charging | Don't leak secrets, don't crash on the happy path |
| **Launch-ready** | hundreds of users, or handles real data, or about to launch | No exposed secrets, no open data, inputs validated, prod/dev split |
| **Scale / Commercial** | thousands+ users, or charging money, or live at size | Launch-ready + won't fall over under load + you'll know when it breaks |

The scanner takes the **highest** tier any answer implies, and if the code is riskier than your
answers claimed, detected reality wins and upgrades the tier.

## Quickstart

It's a [Claude Code](https://claude.com/claude-code) skill — install it, then ask in plain English.

```bash
# user-level install (available in every project)
git clone https://github.com/agent-team-foundation/launch-readiness-scan.git
mkdir -p ~/.claude/skills
ln -s "$PWD/launch-readiness-scan/.claude/skills/production-scan" ~/.claude/skills/production-scan
```

Then, from inside the repo you want to check, open Claude Code and say:

> *"Is my project production ready? Scan it before I launch."*

The skill asks 4 short calibration questions, runs the applicable audits, prints the report, and
writes it to `.production-scan/` in the scanned repo. Full walkthrough and the other install options
(per-project, plugin) are in **[`docs/ONBOARDING.md`](docs/ONBOARDING.md)**.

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
    report-template.html  # local-fallback HTML report (when the hosted upload fails)
docs/
  ONBOARDING.md       # install + first-run walkthrough + reading the report
  DESIGN.md           # full design doc (rationale, decisions, adversarial-review fixes)
  REVIEWS.md          # the dual-review trail (Codex + Claude), how the skill was hardened
  verticals/          # per-vertical design docs
```

Each finding maps to exactly **one** display dimension (no double-counting) — see the closed
id-prefix → dimension table in [`SKILL.md`](.claude/skills/production-scan/SKILL.md) Step 2.4
and the cross-module ownership matrix in Step 4.

## Design & review

- [`docs/DESIGN.md`](docs/DESIGN.md) — why single-agent + reference modules (not multi-agent
  fan-out), the calibration→tier mapping, the findings→verdict decision function, the
  statically-provable vs. inferred honesty rule, and the report-artifact format.
- [`docs/REVIEWS.md`](docs/REVIEWS.md) — every vertical was researched (vs OSS prior art),
  designed, and **dual-reviewed by Codex + Claude**; the orchestrator was hardened over 10
  adversarial Codex rounds (final verdict: ship).

## Status

**Shipped.** All 11 vertical modules + the meta orchestrator are built and reviewed. The eight
original verticals were dual-reviewed (Codex + Claude, see [`docs/REVIEWS.md`](docs/REVIEWS.md));
rate-limiting, ai-integration, and mobile were added later, and the whole skill was re-hardened
across a further multi-round dual audit (2026-07).
