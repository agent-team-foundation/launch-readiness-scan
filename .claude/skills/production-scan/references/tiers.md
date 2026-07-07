# Audit tiers — selection & the bar per tier

The tier is **inferred from the code** — the user is not asked (SKILL.md step 0.2). The detected
signals (mainly **scale**, **real user data**, and **money**) map to one of three tiers, defaulting to
**Launch-ready**. Each tier defines **which verticals are in scope** and **how strict "pass" is**. The
model still judges each finding by its module's rules; the tier sets the bar (via each module's
per-tier severity table).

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

1. **Default to Launch-ready.** Absent a hard signal, judge at **Launch-ready** — the safe middle bar,
   where most vibe-coded repos land.
2. **Take the highest tier any detected signal implies.** Real (non-dead) payment handling — a Stripe
   key, a `charges`/`subscriptions` table — OR evidence of thousands+ of real users → **Scale**
   (highest stakes), even for a small-looking repo. A `users`/`password` table, real auth, a deploy
   target, or any personal data keeps it at Launch-ready (the default).
3. **Drop to Hobby/Demo only when unmistakable** — a static/local-only project with no server, no auth,
   no persisted user data, no deploy target. When in doubt, stay at Launch-ready; never audit below what
   the code clearly does.
4. **State the chosen tier in the report, and that it was inferred**, so the user sees the bar and can
   correct it cheaply: `"Not yet — judged at Launch-ready (inferred from the code). Tell me if it's a
   demo or handles payments and I'll re-scan."`

## No blocking on the tier

The tier never blocks the scan: it defaults to Launch-ready and the code decides the rest. Missing or
ambiguous signals just leave it at the default — never stall waiting for a user answer, because the
user is never asked. The report states the tier was inferred and invites a one-line correction, so the
only case where the tier costs the user any attention is when the inference is wrong.

## Tier → verdict (handled in SKILL.md)

The tier sets per-finding severity; SKILL.md then maps findings to a verdict with a deterministic
function (any fatal → Do not launch; else any serious → at most Not yet; else only minors →
Almost there; else → Ready to launch). Two runs of the same repo at the same tier must yield the
same verdict.
