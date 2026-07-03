# Audit tiers — selection & the bar per tier

The calibration answers (mainly **scale**, **real user data**, and **money**) map to one of three
tiers. Each tier defines **which verticals are in scope** and **how strict "pass" is**. The model
still judges each finding by its module's rules; the tier sets the bar (via each module's per-tier
severity table).

## The three tiers

| Tier | Triggered by | In scope | Bar for "pass" |
| --- | --- | --- | --- |
| **Hobby / Demo** | <~10 users, no real user data, not charging, "still building" | Secrets always in scope; auth, input/data safety, error-handling, deploy-config still apply where present and **can be serious/fatal at Hobby** (per each module's own Hobby column — e.g. an exposed `service_role`/admin key is `fatal` at every tier; a confirmed-open datastore is `serious` at Hobby, `fatal` at Launch-ready+). Tests / observability are advisory or skipped. **Baseline performance is in scope** (obvious N+1 / unbounded queries / missing pagination / no caching on hot reads, scored per the performance module's Hobby column); only the deeper Scale-only performance checks (load behaviour, connection-pooling depth) wait for Scale. | Don't leak secrets; lock down an open datastore; don't crash on the happy path. The exact Hobby bar per area is each module's Hobby severity column — NOT a blanket "everything advisory". |
| **Launch-ready** | hundreds of users, OR handles real user data, OR preparing to launch | Secrets + Auth/access + Input/data safety + basic Error handling + basic Deploy/config + **baseline performance** (N+1 / unbounded queries / missing pagination / no caching on hot reads, scored per the performance module's Launch-ready column; deeper Scale-only performance checks wait for Scale). Tests / observability advisory. | No exposed secrets, no open data, inputs validated, no obvious crash paths, prod/dev config split. **This is the default tier.** |
| **Scale / Commercial** | thousands+ users, OR charging money, OR already live at size | All of Launch-ready PLUS performance/scalability, observability (error tracking + logging), reliability depth, and compliance flags if charging | Everything in Launch-ready solid, plus it won't fall over under load and you'll know when it breaks. |

## Cross-tier vertical scope (rate-limiting, ai-integration, mobile)

The three newest verticals are **not tier-gated on/off** the way tests/observability are — they
follow their own applies-when gates at every tier:

- **`rate-limiting` is in scope at ALL tiers (baseline).** Wherever a public / auth / expensive
  endpoint exists, per-IP + per-account + global caps are checked from Hobby up (an unthrottled auth
  endpoint is the #1 vibe-coded critical). The tier only sets how hard each rate-limit finding is
  judged via the module's per-tier severity column, not whether the vertical runs.
- **`ai-integration` applies when detected, at all tiers.** If an AI/LLM provider SDK is imported and
  used, the vertical runs from Hobby up (key exposure, missing usage/spend caps, prompt injection,
  unsafe model-output rendering). N/A when no AI SDK is used.
- **`mobile` applies when detected, at all tiers.** If a React Native / Expo / native mobile surface
  is present, the vertical runs from Hobby up (secure token storage, bundled-secret extraction,
  deep-link validation). N/A for a pure-web repo.

In every case the tier sets the **bar** (each module's per-tier severity column), never whether the
vertical is scanned.

## Selection rule

1. **Take the highest tier any answer implies.** Handles payment data OR charging money → **Scale** (unconditional, highest stakes); other real user data / hundreds of users → at least Launch-ready, even if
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
batch and bails, run at the inferred tier rather than blocking. Q3–Q4 refine scope and the
report's wording; Q4 can still upgrade the tier (charging money → Scale), but the floor never drops.

## Tier → verdict (handled in SKILL.md)

The tier sets per-finding severity; SKILL.md then maps findings to a verdict with a deterministic
function (any fatal → Do not launch; else any serious → at most Not yet; else only minors →
Almost there; else → Ready to launch). Two runs of the same repo at the same tier must yield the
same verdict.
