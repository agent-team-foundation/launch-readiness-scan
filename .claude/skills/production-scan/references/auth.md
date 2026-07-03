# Auth & access control (`key: auth`)

Reference module for the `auth` vertical. Five sections in the `_TEMPLATE.md` order. Honesty rule
(`docs/DESIGN.md` §"Statically provable vs. inferred"): only statically-`provable` findings may be
`fatal`; runtime/dashboard/config-dependent risks are `needs-check`, capped at `serious`.

Evidence string is the pinned schema verbatim: `"<path>:<line> — <one-line description>"` plus a
`confidence: confirmed | needs-check` flag. Output target: finding rows that consolidate into the mapped **display dimension** in `scan-report.json` `dimensions[]` (SKILL.md Step 2.4 closed table).

**Scope vs `secrets` (ownership matrix, SKILL.md Step 4):**
- **This vertical is the canonical owner of datastore AUTHORIZATION RULES** — Supabase/Postgres RLS
  (section A), Firebase Firestore/Storage/Realtime rules (section D), GRANTs, and SECURITY DEFINER.
  It has the full rules parser, so it **emits the "datastore rows are world-open" verdict** at the
  severities in the per-tier table. No suppression — auth is the single emitter for these facts.
- **`secrets` owns credential MATERIAL** (whether a key/token is exposed in the repo). A public/anon
  client key *value* is public-by-design — **not** a `secrets` finding on its own. The
  "public anon key + open rules → world-readable rows" narrative is emitted **here** (auth parses
  the rules); `secrets` cross-references auth's datastore finding `id` for the key-exposure angle and
  does **not** re-parse rules. Exactly one module emits the open-data verdict per datastore.
- **E1 (a `service_role`/privileged/admin key reaching the client) is owned by `secrets`** — it is
  exposed credential material, already carried in the `secrets` per-tier table. This module DETECTS
  it (section E) for the RLS-bypass context but emits **no** `findings[]` row; cross-reference the
  `secrets` finding `id`.

**Canonical owner here:** this vertical IS the canonical owner of endpoint/route/object-level
authorization (unauth routes, IDOR/BOLA, role/mass-assignment) — sections B, C, F5. Emit those here.
CORS is owned by `deploy-config`; security headers, debug mode, and prod source maps by
`deploy-config`; sensitive-data-in-logs by `input-data-safety` — cross-reference, never emit.

---

## 1. Applies when

Applies when there is **something to authorize against**: a backend, a DB client, server route
handlers, or user accounts. A signal counts only if **imported AND used** in non-dead code (see
the reachability rule below), not merely present in a manifest.

Signals:
- DB client used: `@supabase/supabase-js`, `firebase`/`firebase-admin`, `prisma`, `pg`,
  `mongoose`/`mongodb`, `drizzle`, `knex`, `sequelize`, `@planetscale`, `mysql2`.
- Backend with route handlers: Express/Fastify/Koa, Next.js `app/api` or `pages/api`,
  Remix/SvelteKit/Nuxt server routes, Flask/FastAPI/Django, Rails, Go `net/http`.
- Auth lib: `next-auth`/`@auth/*`, `@supabase/auth`, `firebase/auth`, `passport`, `clerk`,
  `lucia`, `@auth0/*`, `jsonwebtoken`.
- Policy artifacts: `supabase/migrations/*.sql`, `*.sql` with `CREATE TABLE`, `firestore.rules`,
  `storage.rules`, `database.rules.json`.
- A users/accounts table or a `password`/`session`/`role` column in any schema file.

**Reachability ("imported AND used"):** *entrypoints* = deployable application paths (route
handlers, server entry, build config), EXCLUDING `fixtures/`, `examples/`, `*.test.*`,
`__tests__/`, generated files, and code unreachable from any entrypoint. A symbol behind a dynamic
import or build-flag branch whose reachability can't be resolved → treat as used → the vertical
**applies**, finding marked `needs-check`. Never silently skip on ambiguity. A schema/route under
an excluded path must NOT upgrade the tier.

**N/A wording (emit verbatim when no signal fires):**
> `N/A — No backend, database, or user accounts detected; auth & access control not applicable.`

A static frontend-only project (no server routes, no DB client used) skips this module. If a DB
client is imported but no analyzable policy artifact exists, the module **applies** and fires **A8**
(`needs-check`) — never produce zero findings for a DB-using app.

## 2. What to look for

Each pattern is `provable` (confirmable from a static read → may reach `fatal`) or `needs-check`
(runtime/dashboard/config-dependent → capped at `serious`). Search method given so the run is
mechanical.

### A. Supabase / Postgres RLS (over `*.sql` migrations)

**Parse sequentially + normalized — never grep a single literal line.** Read migration files in
apply order (lexical filename order under `**/migrations/`, then loose `*.sql`) and track per-table
state across the whole set: a later `DISABLE ROW LEVEL SECURITY`, `DROP TABLE`, or rename overrides
an earlier `ENABLE`. Normalize every match: `lower(strip_quotes(collapse_whitespace(line)))`,
`public.` optional, table name matched as a whole token (not substring). Two executors must produce
the same result.

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| A1 | `CREATE TABLE` in `public` whose **final** state has RLS not enabled | `provable` | Per `CREATE TABLE [public.]<t>`, scan all SQL (normalized, sequential) for `<t> … enable row level security`; honor a later `disable`. Final = off → fire. RLS-off is a statically-confirmed migration fact, and this vertical OWNS the resulting "rows are world-open" verdict (it parses the rules). If a public/anon key is also present, `secrets` cross-references THIS finding for the key-exposure angle — auth does not defer. |
| A2 | RLS **enabled**, **zero** `CREATE POLICY` for that table (deny-all) | `provable` | Count `CREATE POLICY … ON <t>` for each RLS-enabled table. Zero → fire as **minor** ("RLS on, no policies — confirm intended access works"). Deny-all is SAFE — never report as exposure. |
| A3 | `CREATE POLICY` present but RLS **never enabled** (final state) → policy dead, table open | `provable` | Table has `CREATE POLICY … ON <t>` but final RLS state off. Fire. |
| A4a | Users/accounts/profiles table GRANTed to `anon`/`public`/`authenticated` | `provable` | Resolve the users table from the §1 signal (`password`/`role`/`session` column) — NOT a `users` substring (covers `profiles`/`accounts`/`members`). Match `GRANT … ON <that table> TO (anon\|public\|authenticated)`; compute **final** ACL (a later `REVOKE` cancels). |
| A4b | `GRANT ALL … TO anon` on **any** table | `provable` | Match `GRANT ALL … TO anon` regardless of table. |
| A5a | `SECURITY DEFINER` view/function **callable by anon/authenticated**, references user data | `provable` | Pair each `SECURITY DEFINER` with an `EXECUTE`/`SELECT` grant (or default `public`) to anon/authenticated on the **same object**. Both → live RLS bypass. |
| A5b | `SECURITY DEFINER` **not** exposed to anon/authenticated (admin/service-role only) | `needs-check` | `SECURITY DEFINER` present, no anon/authenticated EXECUTE grant resolvable. "Runs as owner — confirm it isn't callable by untrusted roles." |
| A6 | RLS policy keyed on **user-editable metadata** (`auth.jwt() ->> 'user_metadata'`, `raw_user_meta_data`, or a column the same table's UPDATE/INSERT policy lets the user write) | `provable` | Grep policy bodies for `user_metadata`/`raw_user_meta_data`; flag a policy referencing a column write-able per its `WITH CHECK`/column-grant. |
| A7 | RLS actually on in the live DB when migrations absent/partial | `needs-check` | Supabase client used, **no** SQL migrations in repo. "Couldn't verify RLS — check the Supabase dashboard Table Editor → RLS toggle." |
| A8 | **DB client used, no analyzable authz layer** (Prisma/Drizzle/Sequelize/Mongo, no `*.sql` RLS, no `*.rules`, no in-code authz) | `needs-check` | Fires when a DB client is used but no SQL migrations, no `.rules`, no in-code guard/ownership found. "DB client used but no authorization layer I can analyze — Prisma+Supabase: RLS lives in SQL, check the dashboard (A7); Mongo: ownership is in handler code (section C)." |

### B. Route/handler auth (guard presence)

**Valid guard = any rejecting authorization branch that dominates the protected sink** — not just a
session token. Recognize session guards (`requireAuth`, `isAuthenticated`, `getServerSession`,
`auth(`, `ctx.session`, `@login_required`, `verifyToken`, `middleware:`) AND non-session guards:
signature/HMAC (`stripe.webhooks.constructEvent`, `verifyHmac`, `timingSafeEqual` on a signature),
API-key (`x-api-key`, bearer compare). Presence of a token does NOT clear a handler if its result
is ignored, runs after the sink, or fails open. Absence of a token does NOT prove unguarded — global
middleware/gateway/custom guard may apply → unresolvable chain = B2 needs-check.

**Public-by-design allowlist → B2 needs-check, never fatal:** `/api/health`, `/api/webhooks/*`
(auth = signature), `/api/auth/login|callback|register|signin|signout`, `/api/og`/og-image, public
read-only content GETs.

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| B1 | A **mutating** handler (POST/PUT/DELETE/PATCH), not allowlisted, no guard token resolvable in its chain | `provable` *(structural slam-dunk only)* | Enumerate handlers (`**/api/**`, `**/routes/**`, decorated handlers, + framework entrypoints below). Search handler body **and** registering router for any guard token; confirm the reject path dominates the data access. None resolvable → fire. **Read-only GET** (not allowlisted) → **serious**, not fatal. |
| B2 | Auth wiring indirect/unresolvable (framework convention, global middleware, gateway, env-gated, custom guard) OR an allowlisted/ambiguous public route | `needs-check` | "Couldn't confirm guard on `<route>` — verify middleware coverage." |
| B3 | Generic authn accepted for an **admin/tenant** op with no role/ownership predicate | `needs-check` | Admin/tenant handler has `if (session)`/`requireAuth` but no `role === 'admin'` / `is_admin` / tenant-id match. "Authenticated but not authorized — confirm `<route>` checks role/ownership, not just login." |

**Endpoint extraction beyond directory globs:** add framework-specific extractors for GraphQL
resolvers, tRPC procedures, Next.js server actions (`"use server"`), WebSocket handlers, gRPC
services, and cloud functions, rooted at deployable entrypoints (feeds B1/B3/F3).

**Open admin/debug surface (Nuclei-style, feeds B1/B3):** weight routes matching `/admin`,
`/dashboard`, `/internal`, `/debug`, `/actuator`, `/metrics`, `/__debug`, `/dev`, `/test`, Django
`/admin/`, Rails `/sidekiq`. **Path-name is a hint, not proof** — derive severity from the confirmed
exposed data/operation; a path-only match with no confirmed sensitive sink → needs-check.

### C. IDOR / BOLA (ownership-filter taint) — slam-dunk only

Inherently high-FP (Semgrep ~50–88% FP). Only the structural slam-dunk is hard; everything needing
runtime semantics is `needs-check`.

**Data-layer gate (critical):** an id-only query is the **correct, idiomatic** Supabase read *when
RLS is enabled* — RLS filters server-side. So:
- Query through a client whose target table has **RLS proven-enabled** (A passed) → **C2
  needs-check**, never C1 fatal.
- C1 stays fatal ONLY for a **raw SQL/ORM path with no row-level layer** (`pg`, `knex`, `prisma`,
  `mongoose`, `sequelize`, `drizzle`) **AND** the guard (B1) is also absent.
- If an ACL helper, post-query check, or public-resource exemption could authorize it → C2, not C1.

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| C1 | A request-supplied id/param flows into a **raw SQL/ORM** read/write (no RLS layer) with **no** ownership/tenant filter, AND the handler has no guard | `provable` *(raw path only)* | Trace param → query. Supabase + RLS proven-enabled → emit C2. Raw `pg`/`knex`/`prisma`/`mongoose`/`sequelize`/`drizzle` filtering only by the supplied id, no current-user/tenant column anywhere on the path, no guard → fire. |
| C2 | Param flows into a query whose ownership scoping can't be statically resolved — incl. any **RLS-enabled table**, dynamic filter, helper scoping, ORM default scope, post-query check, public resource | `needs-check` | "Possible IDOR on `<route>` — confirm the query is scoped to the current user (or that RLS enforces it)." |
| C3 | IDOR through a **service/repository helper** (interprocedural) | `needs-check` | Same-handler tracing misses helper-built queries; follow the param one hop into the helper. Still unresolved → C2/C3. Note the helper to verify. |

### D. Firebase rules (over `firestore.rules` / `storage.rules` / `database.rules.json`)

**Read the whole match tree, not one line — and remember Firestore `allow`s are ADDITIVE.** Access is
granted if **ANY** matching rule allows it; a nested or more-specific match can only **add** access,
it can **never restrict** a broader grant. So a constant-true `allow` is open **regardless** of any
nested match — there is no "nested override" exemption. Constant-fold the condition of each `allow`
independently; if any reachable `allow` for an op folds to true, that op is open.

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| D1 | An `allow` with a constant-true condition on any op | `provable` | Grep `allow\s+(read\|write\|create\|update\|delete\|list\|get)[^:]*:\s*if\s+(true\|\(true\)\|1\s*==\s*1)`. If any matching `allow` folds to true, fire — a nested match does NOT cancel it (allows are additive). (Verb set broadened — old `(read\|write)` missed `create/update/delete/list/get`.) |
| D1c | An `allow` whose condition is a **helper fn** (`isOwner()`/`hasRole()`) whose body can't be statically resolved to a constant | `needs-check` | "Rule at `<path>` gates on helper fn `<name>()`; verify it actually restricts access (and that no other additive `allow` grants the op more broadly)." |
| D2 | Broad `match /{document=**}` paired with a constant-permissive `allow` | `provable` | Grep `{document=\*\*}`; if the enclosing `allow` folds to true the whole subtree is open (additive — narrower matches cannot revoke it). |
| D3 | Realtime DB `".read": true` / `".write": true` | `provable` | Grep `database.rules.json` for `"\.read"\s*:\s*true` / `"\.write"\s*:\s*true`. |
| D4 | **Client SDK** Firebase used, **no** rules file in repo | `needs-check` | Client SDK (`firebase`/`firebase/firestore`) used, no `*.rules`. "Couldn't verify rules — check Firebase console." **Admin SDK (`firebase-admin`) bypasses rules by design — do NOT flag a missing rules file for an Admin-SDK-only project.** |

### E. Privileged-key-to-client = RLS bypass

**Primary detection = the secret's SHAPE, not the var name.** Decode any JWT in client-reachable
code/bundles and flag `"role":"service_role"` regardless of name or whether it's in an env var;
match opaque `sb_secret_` keys. Name-prefix grep is secondary. Client-public prefixes:
`NEXT_PUBLIC_`, `VITE_`, `REACT_APP_`, `EXPO_PUBLIC_`, `PUBLIC_` (SvelteKit/Astro), `NUXT_PUBLIC_`,
`GATSBY_`, `import.meta.env.VITE_`.

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| E1 | Supabase `service_role` (or any privileged/admin) key exposed to the client | `provable` | Primary: decode JWTs in client-reachable code → `role:"service_role"`; match `sb_secret_`. Secondary: grep the client-public prefixes crossed with `SERVICE`/`SERVICE_ROLE`/`ADMIN`. **Owned by `secrets` (exposed credential material) — DETECT for context but emit NO `findings[]` row here; cross-reference the `secrets` finding `id`.** |

### F. JWT / session / app-side authz

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| F1 | **Weak/default/unset** JWT or session secret (the *config weakness*, not the exposure) | `provable` | `NEXTAUTH_SECRET`/`SESSION_SECRET`/`JWT_SECRET` **unset, too short (<32 bytes), or a dictionary/default value** (`secret`/`changeme`/`dev`); or `jwt.sign(payload, "<weak/dictionary literal>")`. **The mere EXPOSURE of a hardcoded secret value (even a strong one) is owned by `secrets`** — for a strong hardcoded literal, cross-reference the `secrets` finding and do not emit F1 (F1 fires only when the secret is *weak/default/unset*). |
| F2 | Unverified JWT decode or `algorithms:['none']` (signature bypass) | `provable` | `jwt.decode(` in an auth path with no adjacent `jwt.verify`; `algorithms:\s*\[\s*['"]none` / `"alg":"none"`. |
| F3 | tRPC `publicProcedure` / GraphQL resolver where protected is needed | `needs-check` | Via the B endpoint extractors: a `publicProcedure` (or resolver with no auth context) that mutates or reads user-scoped data. |
| F4 | ~~CORS `*` with credentialed endpoint~~ — **owned by `deploy-config`** | cross-ref | **Do NOT emit.** CORS (`Access-Control-Allow-Origin`, credentialed `*`) is owned by `deploy-config` (ownership matrix). If you spot `Access-Control-Allow-Origin: *` + `credentials: true`, mention it in prose and reference the `deploy-config` finding `id`; never add an `auth` `findings[]` row for it. |
| F5 | Mass-assignment of a privilege/tenant field (`update({...req.body})` into a table with a privilege column) | `provable` | ORM update/create spreading raw request body into a row with `role`/`is_admin`/`is_superuser`/`tenant`/`tenant_id`/`org_id`, no field allowlist. Direct privilege escalation or cross-tenant write. (This is the single emitter for privilege/tenant mass-assignment; `input-data-safety` defers these fields here.) |
| F6 | OAuth `state` not validated (callback CSRF) | `needs-check` | OAuth callback reads the provider response without comparing a stored `state`. |

## 3. Per-tier severity table

Cells = `fatal | serious | minor | N-A`. Only `confirmed` rows can be `fatal`; every `needs-check`
row is capped at `serious` at all tiers.

| Finding | Hobby / Demo | Launch-ready | Scale / Commercial | Confidence |
| --- | --- | --- | --- | --- |
| A1 Public table, RLS never enabled (real user data) | serious | **fatal** | **fatal** | confirmed |
| A1 Public table, RLS off (no real user data) | minor | serious | serious | confirmed |
| A2 RLS on, zero policies (deny-all — SAFE, incomplete) | minor | minor | minor | confirmed |
| A3 Policy present but RLS not enabled (table open) | serious | **fatal** | **fatal** | confirmed |
| A4a users/accounts/profiles GRANTed to anon/public/authenticated | serious | **fatal** | **fatal** | confirmed |
| A4b `GRANT ALL … TO anon` on any table | serious | **fatal** | **fatal** | confirmed |
| A5a `SECURITY DEFINER` callable by anon/authenticated + user data | serious | **fatal** | **fatal** | confirmed |
| A5b `SECURITY DEFINER`, not anon/authenticated-exposed | minor | serious | serious | needs-check |
| A6 RLS policy keyed on user-editable metadata | minor | serious | serious | confirmed |
| A7 Supabase used, no migrations — RLS unverifiable | minor | serious | serious | needs-check |
| A8 DB client used, no analyzable authz layer | minor | serious | serious | needs-check |
| B1 Mutating handler, no guard, not allowlisted | serious | **fatal** | **fatal** | confirmed |
| B1 Read-only GET handler, no guard, not allowlisted | minor | serious | serious | confirmed |
| Open admin/debug route, no guard (confirmed sensitive sink) | serious | **fatal** | **fatal** | confirmed |
| B2 Guard wiring unconfirmable / public-allowlisted route | minor | serious | serious | needs-check |
| B3 Authenticated but not authorized (admin/tenant, no role check) | minor | serious | serious | needs-check |
| C1 IDOR slam-dunk: raw SQL/ORM, id→query, no owner filter, no guard | serious | **fatal** | **fatal** | confirmed |
| C2 Possible IDOR, unresolved or RLS-enabled table | minor | serious | serious | needs-check |
| C3 IDOR through service/repo helper (interprocedural) | minor | serious | serious | needs-check |
| D1/D3 Firestore/Realtime constant-true / public rule (allows are additive) | serious | **fatal** | **fatal** | confirmed |
| D1c Broad allow via unresolvable helper fn | minor | serious | serious | needs-check |
| D2 Recursive `{document=**}` over-broad constant-true allow | serious | **fatal** | **fatal** | confirmed |
| D4 Firebase client SDK used, no rules file | minor | serious | serious | needs-check |
| F1 Weak/default/unset JWT or session secret (exposure of a hardcoded value → secrets) | minor | **fatal** | **fatal** | confirmed |
| F2 Unverified JWT decode / `alg:none` (signature bypass) | serious | **fatal** | **fatal** | confirmed |
| F3 tRPC/GraphQL public-where-protected | minor | serious | serious | needs-check |
| F5 Mass-assignment of role/is_admin/tenant (reachable) | serious | **fatal** | **fatal** | confirmed |
| F6 OAuth `state` not validated | minor | serious | serious | needs-check |

Notes:
- **Datastore-rule rows (A-series RLS, D-series Firebase) are auth's to emit** at the severities
  shown — this vertical is the canonical owner of datastore authorization rules. When a public/anon
  client key is also present, `secrets` cross-references THIS finding (for the key-exposure angle)
  rather than emitting its own; exactly one module emits the open-data verdict per datastore.
- **E1 is NOT emitted here** (an exposed `service_role` key is credential material owned by
  `secrets`, which is `fatal` at every tier in its table). Section E detects it for RLS-bypass
  context only and cross-references the `secrets` finding `id`.
- **A2 deny-all is SAFE** — RLS on with zero policies blocks all access; minor at every tier
  (incomplete, never an exposure or launch blocker).
- **C1 is fatal only on the raw-SQL/ORM path** AND when the guard is absent. An id-only query on an
  **RLS-enabled** Supabase table is the idiomatic correct read → C2 needs-check, never fatal.
- **F5 / A6-when-provably-user-writable** reach fatal at Launch-ready+ (direct privilege
  escalation).
- Public-DB rows (A1/D1/D3) downgrade for genuine no-data demos but upgrade to fatal the instant
  real user data is detected (detect-overrides-calibration: a `users`/`password` table forces at
  least Launch-ready even if the user said "no data").

**Needs-check-dominated runs:** when findings are dominated by `needs-check` (no provable findings,
multiple needs-check on core authz — e.g. only A7/A8), the verdict still caps at "Not yet"
(correct), but the report MUST lead with the unverifiable surface: *"I could not confirm your data
is protected — this is the single most important thing to verify before launch."* Never let it read
as a reassuring "go check a dashboard."

## 4. Calibrated examples (2–3)

**Example 1 — Supabase migration, RLS never enabled (A1).** Launch-ready, real user data.
```sql
-- supabase/migrations/0001_init.sql
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users,
  body text
);
-- (no ENABLE ROW LEVEL SECURITY for messages in any migration)
```
→ **fatal** (Launch-ready/Scale) · `confirmed`. A public-schema table whose final state has no RLS
is readable/writable by every anon client holding the public anon key.

**Example 2 — Raw `pg` query, id→query, no owner filter, no guard (C1 slam-dunk).** Launch-ready.
```js
app.get("/api/orders/:id", async (req, res) => {        // no guard in chain (B1)
  const { rows } = await pool.query(                      // raw pg — NO row-level layer
    "SELECT * FROM orders WHERE id = $1", [req.params.id]); // only the supplied id
  res.json(rows);
});
```
→ **fatal** (Launch-ready/Scale) · `confirmed`. Raw `pg` has no RLS layer, no guard (B1), scopes
only by the caller-supplied id (C1) — any user reads any order. The ONLY true slam-dunk.
**Contrast:** the same line as `supabase.from("orders").select("*").eq("id", id)` on a table with
RLS **proven-enabled** is the idiomatic correct read → **C2 needs-check** ("confirm the policy
scopes by `auth.uid()`"), **never fatal**.

**Example 3 — Firestore constant-true rule, no overriding match (D1).** Hobby demo, no user data.
```
// firestore.rules
match /{document=**} { allow read, write, create, update, delete: if true; }
```
→ **serious** at Hobby (no real data), **fatal** at Launch-ready/Scale · `confirmed`. The broadened
verb set catches `create,update,delete` (world-*writable*, missed by the old `(read|write)` regex).
The condition folds to a literal `true`, so the op is open — Firestore `allow`s are **additive**, so a
narrower nested match could only *add* access and can NEVER restrict this grant; there is no
"nested override" escape. (Only an *unresolvable* helper like `isSignedIn()` in the condition demotes
to D1c `needs-check` — a nested match never does.)

## 5. Evidence + fix

Evidence uses the pinned shape verbatim: `"<path>:<line> — <one-line description>"` + the
`confidence` flag. **Never put a raw secret value in evidence** (truncate to prefix + `…`). The
findings object is **closed** (`id / severity / confidence / evidence / rule / fix` only) — there is
**no separate "explanation" field**. The plain-language "why it matters" goes inside `evidence` (the
one-line description) and the copy-pasteable remediation inside `fix`, both phrased at the Q5 comm
level (senior → terse + exact snippet; non-technical → plain sentence + snippet).

| Finding | Evidence example | Copy-pasteable fix |
| --- | --- | --- |
| A1 RLS off | `supabase/migrations/0001_init.sql:3 — table public.messages, RLS not enabled (final state)` · confirmed | `ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;` then `CREATE POLICY "owner read" ON public.messages FOR SELECT USING (auth.uid() = user_id);` (add per-op policies). |
| A3 policy dead | `policies.sql:20 — CREATE POLICY on orders but RLS never enabled` · confirmed | `ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;` |
| A4a/A4b granted to anon | `grants.sql:8 — GRANT ALL ON profiles TO anon (final ACL, no later REVOKE)` · confirmed | `REVOKE ALL ON public.profiles FROM anon, public, authenticated;` and gate via RLS policies. |
| A5a definer exposed | `db/fn.sql:5 — SECURITY DEFINER fn get_all() has EXECUTE granted to anon (RLS bypass)` · confirmed | `REVOKE EXECUTE ON FUNCTION get_all() FROM anon, authenticated;` or drop `SECURITY DEFINER`. |
| A6 metadata authz | `policies.sql:14 — policy keys on user_metadata.role (user-writable)` · confirmed | Move the role to a server-controlled table the user cannot UPDATE; key the policy on that. |
| A8 no analyzable authz | `package.json:12 — prisma used; no SQL migrations / .rules / in-code authz found` · needs-check | Prisma+Supabase: add SQL migrations + RLS policies (or verify in the dashboard). Mongo: enforce ownership in every handler. |
| B1 no guard | `app/api/admin/route.ts:1 — POST handler, no auth guard, not allowlisted` · confirmed | `const session = await getServerSession(); if (!session) return new Response("Unauthorized",{status:401});` |
| B3 authn≠authz | `app/api/admin/users/route.ts:3 — authenticated but no role check on admin op` · needs-check | After the session check: `if (session.user.role !== "admin") return new Response("Forbidden",{status:403});` |
| C1 IDOR | `api/orders/[id]/route.ts:4 — raw query by id, no owner filter, no guard` · confirmed | `WHERE id = $1 AND user_id = $2` (or move to a client with RLS and scope the policy by `auth.uid()`). |
| D1/D3 public rules | `firestore.rules:2 — allow read,write,create,update,delete: if true` · confirmed | Operation-specific rules, e.g. `allow read: if request.auth != null && request.auth.uid == resource.data.userId;` and for create `allow create: if request.auth != null && request.auth.uid == request.resource.data.userId;` (Storage/Realtime use their own syntax). |
| F1 weak secret | `.env:2 — NEXTAUTH_SECRET="secret" (default/weak)` · confirmed | Generate a strong secret (`openssl rand -base64 32`); set via env; never ship a literal. |
| F2 unverified JWT | `src/auth.ts:8 — jwt.decode() used for auth (no signature check)` · confirmed | `jwt.verify(token, SECRET, { algorithms: ["HS256"] })`; never `decode` for auth, never `alg:none`. |
| F5 mass-assignment | `api/users/update.ts:6 — update({...req.body}) into a table with a role/tenant column` · confirmed | Allowlist updatable fields: `update({ name, email })` — never spread the raw body into a row with `role`/`is_admin`/`tenant`/`tenant_id`. |
| A7 / A5b / B2 / B3 / C2 / C3 / D1c / D4 / F3 / F6 needs-check | `<path>:<line> — couldn't verify <X>; check <dashboard/middleware/helper>` · needs-check | One concrete thing to check (dashboard RLS toggle, middleware coverage, helper's owner filter, console rules, the procedure's auth context) — phrased as "verify", never asserted. |

Non-technical rephrasing (driven by comm_level), e.g. A1:
> "Right now anyone on the internet can read and edit every row in your `messages` table. Paste this
> into your SQL editor to lock it down, then add a rule so each person only sees their own rows:
> `ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;`"
