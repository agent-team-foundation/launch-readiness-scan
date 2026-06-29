# Onboarding — install & run the production-scan skill

This is the **local Claude Code skill** behind the first-tree production-scan landing page. It reads
a repo statically and tells you how far it is from safe-to-launch. This guide covers installing it,
running your first scan, and reading the report.

> Scope note: this is the *scanner skill* only. The in-product (cloud) onboarding flow — sign-in,
> connect-computer, the rendered report card — is a separate surface and is not covered here.

---

## 1. Prerequisites

- [Claude Code](https://claude.com/claude-code) (CLI, desktop, or IDE extension).
- The repo you want to scan, checked out locally.
- That's it — the scan is **static** (it reads files; it never runs your project) and needs no
  build, no DB connection, and no secrets.

## 2. Install (pick one)

A Claude Code skill is auto-discovered from a `.claude/skills/<name>/SKILL.md` directory. Put this
skill on one of the discovery paths:

### Option A — user-level (recommended: available in every project)

```bash
git clone https://github.com/agent-team-foundation/launch-readiness-scan.git
mkdir -p ~/.claude/skills
# symlink keeps it updated with `git pull`; use cp -R instead if you prefer a copy
ln -s "$PWD/launch-readiness-scan/.claude/skills/production-scan" ~/.claude/skills/production-scan
```

### Option B — per-project (vendor it into one repo)

```bash
# from the repo you want to scan
mkdir -p .claude/skills
cp -R /path/to/launch-readiness-scan/.claude/skills/production-scan .claude/skills/production-scan
```

### Verify it loaded

Open Claude Code and check the skill is discoverable (e.g. `/help` or the skills list shows
`production-scan`). If you installed while Claude Code was open, start a new session so it re-scans
the skills directories.

## 3. Run your first scan

Open Claude Code **in the repo you want to check**, and ask in plain English — anything matching the
skill's triggers works:

> *"Is my project production ready?"*
> *"Scan my repo before I launch."*
> *"Is my vibe-coded app safe to ship?"*

What happens, in order:

1. **Calibration (2–3 short questions).** You'll be asked, in two small batches:
   - *Expected user scale* — under ~10 / hundreds / thousands+
   - *Handles real user data?* — none / emails+passwords / payments / PII
   - *Launch stage* — still building / preparing to launch / already live
   - *(then)* project type / charging money, and your engineering level
   You can stop after the first batch — questions 1–2 alone pick a valid tier. Your **engineering
   level** sets how the report is worded (plain-language vs. file:line + CVE).
2. **Tier selected.** Your answers map to **Hobby/Demo**, **Launch-ready** (default), or
   **Scale/Commercial** — and if the code is riskier than your answers (e.g. a `users`+`password`
   table you didn't mention), the scan upgrades the tier and says so.
3. **Detect + audit.** It detects which of the 8 verticals actually apply (a static site won't get
   an auth finding) and runs only those, collecting `file:line` evidence.
4. **Verdict + report.** A deterministic verdict — **Ready to launch / Almost there / Not yet / Do
   not launch** — plus the must-fix list and a per-vertical breakdown.

## 4. Where the report goes

The scan writes to **`.production-scan/`** in the scanned repo:

| File | What it is |
| --- | --- |
| `<ISO-date>-scan-report.json` | the machine-readable contract (the source of truth) |
| `<ISO-date>-scan-report.md`   | the human report, written at your communication level |
| `latest.json`                 | a copy of the newest JSON (re-scan diff, fix flow) |

`.production-scan/` is **git-ignored by default** — it carries bounded evidence (`file:line —
description`), never raw secret values. Commit a report only if you choose to.

A re-scan diffs against the previous JSON, so it can tell you *"fixed 2, 1 new since `<date>`."*

### Sharing the report (hosted card)

The local JSON is written first (the durable source of truth). The scan then **publishes it to your
own Cloudflare Worker** and prints a shareable URL:

```
Your report: https://first-tree-scan.<your-subdomain>.workers.dev/r/<id>
```

Anyone with that link can open the rendered card — no login; the id is a 16-byte random; **each scan
gets a fresh link** (old links keep working as snapshots).

**One-time setup** (provisions resources in *your* Cloudflare account, free tier):

```bash
wrangler login            # if you aren't already
bin/scan-publish --setup  # creates an R2 bucket (reports) + a small KV namespace (rate-limit),
                          # generates an upload token, and deploys the `first-tree-scan` Worker
```

The upload token is stored only in `~/.scan/published.json` (chmod 600), never in the repo.
Publishing is **rate-limited to 2 reports per 10 minutes per IP** to prevent abuse. If publishing fails
(offline, not set up, R2 not enabled), the scan **falls back to the local file** and prints a
paste-to-agent prompt that walks you through the fix — your report is never lost.

## 5. Reading the verdict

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

## 6. After the report — fixing

The scan **reports and offers**; it does not auto-edit your code. Fixing is a separate,
user-initiated step (the product's fix flow reads `latest.json`). Re-run the scan afterward to see
progress against the previous report.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Skill doesn't appear / isn't invoked | Confirm `~/.claude/skills/production-scan/SKILL.md` (or the per-project path) exists, then start a fresh Claude Code session. |
| "Everything is N/A" | Expected for a tiny static site with no backend — only `secrets` always applies. The report lists what was skipped and why. |
| It asked no questions | You may have a prior `.production-scan/latest.json`; the skill offers "same calibration as last time?" — say no to re-answer. |

See [`DESIGN.md`](DESIGN.md) for the full rationale and [`REVIEWS.md`](REVIEWS.md) for how the skill
was reviewed.
