# Audit tiers — selection & the bar per tier

The calibration answers (mainly **scale**, **real user data**, and **money**) map to one of three
tiers. Each tier defines **which verticals are in scope** and **how strict "pass" is**. The model
still judges each finding by its module's rules; the tier sets the bar (via each module's per-tier
severity table).

## The three tiers

| Tier | Triggered by | In scope | Bar for "pass" |
| --- | --- | --- | --- |
| **Hobby / Demo** | <~10 users, no real user data, not charging, "still building" | Secrets is hard-required; everything else advisory | Don't leak secrets; don't crash on the happy path. Performance / scale / observability = skipped or "nice to have". |
| **Launch-ready** | hundreds of users, OR handles real user data, OR preparing to launch | Secrets + Auth/access + Input/data safety + basic Error handling + basic Deploy/config. Tests / observability advisory. | No exposed secrets, no open data, inputs validated, no obvious crash paths, prod/dev config split. **This is the default tier.** |
| **Scale / Commercial** | thousands+ users, OR charging money, OR already live at size | All of Launch-ready PLUS performance/scalability, observability (error tracking + logging), reliability depth, and compliance flags if charging | Everything in Launch-ready solid, plus it won't fall over under load and you'll know when it breaks. |

## Selection rule

1. **Take the highest tier any answer implies.** Handles payments → at least Launch-ready even if
   "10 users". Charging money → Scale.
2. **Detected reality overrides a softer answer and upgrades the tier (the honesty rule).** If the
   user says "no real user data" but the code has a `users` table with a `password` column, or a
   Stripe key, bump to at least Launch-ready and say so in the report:
   `"You said no user data, but I found <X> — judging at Launch-ready."` Never audit below what the
   code clearly does.
3. **State the chosen tier in the report**, so the user sees the bar they're judged against:
   `"Not yet — judged at Launch-ready level."`

## Minimum viable calibration

Q1 (scale) + Q2 (real user data) alone are enough to pick a tier. If the user answers the first
batch and bails, run at the inferred tier rather than blocking. Q3–Q5 only refine scope and the
report's wording, not the tier floor.

## Tier → verdict (handled in SKILL.md)

The tier sets per-finding severity; SKILL.md then maps findings to a verdict with a deterministic
function (any fatal → Do not launch; else any serious → at most Not yet; else only minors →
Almost there; else → Ready to launch). Two runs of the same repo at the same tier must yield the
same verdict.
