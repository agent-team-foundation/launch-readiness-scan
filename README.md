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
5. **Publishes a shareable card** — the report is pushed to your own Cloudflare Worker and you get
   an unguessable link (`https://first-tree-scan.<your-subdomain>.workers.dev/r/<id>`) anyone you
   send it to can open, no login. The local JSON is written first as the durable source of truth, so
   a scan never loses output even offline. One-time setup: `bin/scan-publish --setup`.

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

The skill asks 2–3 short calibration questions, runs the applicable audits, prints the report,
writes it to `.production-scan/` in the scanned repo, and publishes a shareable link.

### Publishing reports (shareable link)

Reports are hosted on **your own Cloudflare account** (free tier), so you control the data. One-time:

```bash
wrangler login            # if not already
bin/scan-publish --setup  # provisions an R2 bucket + KV (rate-limit) + deploys the Worker
```

After that, every scan auto-publishes and prints
`https://first-tree-scan.<your-subdomain>.workers.dev/r/<id>` — anyone with the link reads it (no
login); the id is a 16-byte random; each scan gets a fresh link. If publishing fails (offline, not
set up), the scan falls back to the local `.production-scan/` file with a clear message. Publishing
is rate-limited to 2 reports per 10 minutes per IP. Full walkthrough and the other install options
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
docs/
  ONBOARDING.md       # install + first-run walkthrough + reading the report
  DESIGN.md           # full design doc (rationale, decisions, adversarial-review fixes)
  REVIEWS.md          # the dual-review trail (Codex + Claude), how the skill was hardened
  verticals/          # per-vertical design docs
```

Each fact has exactly **one** owning module (no double-counting) — see the ownership matrix in
[`SKILL.md`](.claude/skills/production-scan/SKILL.md) Step 4.

## Design & review

- [`docs/DESIGN.md`](docs/DESIGN.md) — why single-agent + reference modules (not multi-agent
  fan-out), the calibration→tier mapping, the findings→verdict decision function, the
  statically-provable vs. inferred honesty rule, and the report-artifact format.
- [`docs/REVIEWS.md`](docs/REVIEWS.md) — every vertical was researched (vs OSS prior art),
  designed, and **dual-reviewed by Codex + Claude**; the orchestrator was hardened over 10
  adversarial Codex rounds (final verdict: ship).

## Status

**Shipped.** All 8 vertical modules + the meta orchestrator are built and dual-reviewed; Codex's
final pass returned *no remaining issues*. See [`docs/REVIEWS.md`](docs/REVIEWS.md).
