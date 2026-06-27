# launch-readiness-scan

A pre-launch **production-readiness & security scanner** for vibe-coded projects, packaged as a
Claude Code skill. Point it at a repo before you ship; it tells you how far the project is from
safe-to-launch — with `file:line` evidence, not vibes — and what to fix first.

Built as a lead-gen / value surface for [first-tree.ai](https://first-tree.ai).

## What it does

1. **Calibrates** to your project by asking 2–3 short questions (expected scale, whether it
   handles real user data, launch stage, project type, your engineering level). The answers pick
   an **audit tier** and the **language** the report is written in.
2. **Detects** what the project actually is and audits only the **applicable** verticals — no
   fixed checklist, no inventing an auth finding for a static site.
3. **Judges** each finding `fatal / serious / minor / pass` by per-tier rules, then maps findings
   to a verdict with a deterministic decision function (repeatable, not a vibe score).
4. **Produces a report artifact** — a machine-readable `scan-report.json` (the contract) plus a
   human `scan-report.md`, written to `.production-scan/` in the scanned repo.

## The three audit tiers

| Tier | Roughly | Bar |
| --- | --- | --- |
| **Hobby / Demo** | <10 users, no real data, not charging | Don't leak secrets, don't crash on the happy path |
| **Launch-ready** | hundreds of users, or handles real data, or about to launch | No exposed secrets, no open data, inputs validated, prod/dev split |
| **Scale / Commercial** | thousands+ users, or charging money, or live at size | Launch-ready + won't fall over under load + you'll know when it breaks |

The scanner takes the **highest** tier any answer implies, and if the code is riskier than your
answers claimed, detected reality wins and upgrades the tier.

## Layout

```
.claude/skills/production-scan/
  SKILL.md            # the meta skill: calibration, tier logic, run flow, judge model, report
  references/
    _TEMPLATE.md      # the 5-section contract every vertical module follows
    tiers.md          # the 3 tiers + selection rule
    secrets.md        # per-vertical audit rules (applies-when · look-for · severity · examples · fix)
    auth.md
    input-data-safety.md
    error-handling.md
    tests.md
    observability.md
    deploy-config.md
    performance.md
docs/
  DESIGN.md           # full design doc (rationale, decisions, adversarial-review fixes)
```

## Design

See [`docs/DESIGN.md`](docs/DESIGN.md) for the full rationale: why single-agent + reference
modules (not multi-agent fan-out), the calibration→tier mapping, the findings→verdict decision
function, the statically-provable vs. inferred honesty rule, and the report-artifact format.

## Status

Scaffold + design doc landed. Skill modules: in progress.
