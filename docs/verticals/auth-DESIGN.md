# Vertical design — Auth & access control (`auth`)

Status: REVISED (two reviews folded — see §Review fold) · Date: 2026-06-26 · Author: keyitan + Claude
Fills the 5-section contract in `references/_TEMPLATE.md` for the auth/access-control vertical.
Research verdict: **recommendation=adapt, coverage=partial.** This doc specifies how the module
reuses OSS rules (Splinter RLS lints, Semgrep two-pass route+taint heuristic, Nuclei admin-route
signatures, Firebase rules patterns) under the meta's honesty rule (only statically-provable →
fatal; runtime/dashboard-dependent → `needs-check`, capped at serious).

**Scope boundary vs `secrets`:** the secrets vertical owns "is a key exposed at all" (regex +
entropy over tracked files / bundles). The auth vertical owns the *authorization consequence* —
specifically the **service_role / privileged key reaching the client bypasses RLS entirely**
(CVE-2025-48757 class). When both fire on the same key, auth references the secrets finding id
rather than re-detecting; auth's finding is the "RLS is therefore moot" escalation.

---

## 1. Applies when

**Applies when** the project has a backend, a database client, server-side route/controller
handlers, or user accounts — i.e. there is something to authorize against. Concrete detection
signals (each counts only if **imported AND used** in non-dead code, per the meta's detection
precedence):

- DB client imported and used: `@supabase/supabase-js`, `firebase`/`firebase-admin`, `prisma`,
  `pg`, `mongoose`/`mongodb`, `drizzle`, `knex`, `sequelize`, `@planetscale`, `mysql2`.
- Backend framework with route handlers: Express/Fastify/Koa, Next.js `app/api` or `pages/api`,
  Remix/SvelteKit/Nuxt server routes, Flask/FastAPI/Django, Rails, Go `net/http` handlers.
- Auth library present: `next-auth`/`@auth/*`, `@supabase/auth`, `firebase/auth`, `passport`,
  `clerk`, `lucia`, `@auth0/*`, `jsonwebtoken`.
- Schema/policy artifacts present: `supabase/migrations/*.sql`, `*.sql` with `CREATE TABLE`,
  `firestore.rules`, `storage.rules`, `database.rules.json` (Realtime DB).
- A users/accounts table or a `password`/`session`/`role` column in any schema file.

**N/A wording (emit verbatim when no signal fires):**
> `N/A — No backend, database, or user accounts detected; auth & access control not applicable.`

A static frontend-only project (pure React/Vue/static site, no server routes, no DB client used,
only third-party SaaS calls from the browser) **skips this module entirely** — do not invent
findings. If a DB client is imported but usage is unclear, the module **applies** and its findings
are `needs-check` (bias toward auditing) — concretely the A8 catch-all fires.

**"Imported AND used in non-dead code" — executable definition (Codex medium).** *Entrypoints* =
deployable application paths (route handlers, server entry, build output config), excluding
`fixtures/`, `examples/`, `*.test.*`, `__tests__/`, generated files, and code unreachable from any
entrypoint. A symbol behind a dynamic import or a build-flag branch whose reachability can't be
determined statically is treated as **used → applies**, with the finding marked `needs-check`
(bias toward auditing). Never silently skip on reachability ambiguity.

---

## 2. What to look for

Each pattern is tagged `provable` (confirmable from a static read → may reach `fatal`) or
`needs-check` (runtime/dashboard/external-config dependent → "likely / couldn't verify", capped
at `serious`). Search method given for each so the run is mechanical.

### A. Supabase / Postgres RLS — ported from Splinter's exact lints (over `*.sql` migrations)

**Sequential, normalized parsing (Codex C2/C3, Claude A1/A3).** Do NOT grep a single literal line.
Read the migration files **in apply order** (lexical filename order under `**/migrations/`, then
loose `*.sql`) and track per-table state across the whole set, because a later `DISABLE ROW LEVEL
SECURITY`, `DROP TABLE`, or rename overrides an earlier `ENABLE`. **Normalize every match**:
case-insensitive, strip double-quotes, treat `public.` as optional, collapse whitespace/newlines.
Resolve the table identity (schema-qualified, quote-stripped) rather than substring-matching a
literal name. Pin this normalization so two executors produce the same result (tiers.md
determinism rule): `lower(strip_quotes(collapse_ws(line)))`, table name matched as a whole token.

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| A1 | `CREATE TABLE` in `public` schema whose **final** state (after sequential parse) has RLS **not enabled** | `provable` | Per `CREATE TABLE [public.]<t>`, scan all SQL (normalized, sequential) for `<t> … enable row level security`; honor a later `disable`. Final state = off → fire. **Note: RLS-off is the *intended-state* signal, not proof of public access — see A8.** |
| A2 | RLS **enabled** but **zero** `CREATE POLICY` for that table (deny-all) | `provable` | For each table with RLS enabled (final state), count `CREATE POLICY ... ON <t>`. Zero → fire. **Deny-all is SAFE (Codex/Claude): downgraded to minor — it blocks all access, it does not open the table.** Flag only as "RLS on but no policies — confirm intended access works," never as an exposure. |
| A3 | `CREATE POLICY` present but RLS **never enabled** (final state) → policy dead, table open | `provable` | Table has `CREATE POLICY ... ON <t>` but final RLS state is off (normalized, sequential parse per above). Fire. |
| A4a | The users/accounts/profiles table **GRANT**ed to `anon`/`public`/`authenticated` | `provable` | Resolve the users/accounts table from the section-1 signal (users table / `password`/`role`/`session` column), NOT a `users` substring — covers `profiles`, `accounts`, `members`, `user_profiles`. Then match (normalized) `GRANT … ON <that table> TO (anon\|public\|authenticated)`. Compute the **final** ACL across the file set (a later `REVOKE` cancels it). |
| A4b | `GRANT ALL … TO anon` on **any** table (broad anon grant) | `provable` | Match (normalized) `GRANT ALL … TO anon` regardless of `ON …users…`; this is the doc's second clause that the single old regex could not express. |
| A5a | `SECURITY DEFINER` view/function **callable by `anon`/`authenticated`** that references user data | `provable` | Pair each `SECURITY DEFINER` hit with an `EXECUTE`/`SELECT` GRANT (or default `public`) to `anon`/`authenticated` on the **same object**. Both present → live RLS bypass (this is the Supabase `security_definer_view` ERROR-level lint). |
| A5b | `SECURITY DEFINER` view/function **not** exposed to anon/authenticated (admin/service-role only) | `needs-check` | `SECURITY DEFINER` present but no anon/authenticated EXECUTE grant resolvable → may be intentional/unreachable. Default needs-check; note "runs as owner — confirm it isn't callable by untrusted roles." |
| A6 | RLS policy keyed on **user-editable metadata** (`auth.jwt() ->> 'user_metadata'`, `raw_user_meta_data`, or a client-writable column like `is_admin` on a user-updatable table) = trivially bypassable authz | `provable` | Grep policy bodies for `user_metadata` / `raw_user_meta_data`; flag a policy referencing a column the **same table's** UPDATE/INSERT policy lets the user write. Resolve column write-ability via the policy `WITH CHECK` / column-grant, not name guessing. |
| A7 | Whether RLS is **actually on in the live DB** when migrations are absent / partial (policy lives in the dashboard, not the repo) | `needs-check` | If a Supabase client is used but **no** SQL migrations exist in-repo → cannot prove. Emit "couldn't verify RLS — check the Supabase dashboard Table Editor → RLS toggle." Capped at serious. |
| A8 | **DB client used, no analyzable authorization layer** (Prisma/Drizzle/Sequelize/Mongo with no `*.sql` RLS, no `*.rules`, no in-code authz) | `needs-check` | Fires when a DB client is imported+used but there are **no** SQL migrations, **no** `.rules` files, and **no** in-code guard/ownership pattern. The whole A-surface is SQL-migration only; without artifacts a Prisma+Supabase or Mongo app silently yields zero DB findings (worst case for the target audience). Emit "DB client used but no authorization layer I can analyze — Prisma+Supabase: RLS still lives in SQL, check the dashboard (see A7); Mongo: ownership is enforced in handler code, see section C." Capped at serious. |

### B. Route/handler auth — Semgrep two-pass heuristic (PASS 1 = guard presence)

**Guard-token list is NOT session-only (Claude B1, Codex).** A valid guard is any rejecting
authorization branch that dominates the protected operation. Recognize, in addition to session
guards: signature/HMAC verification (`stripe.webhooks.constructEvent`, `verifyHmac`,
`crypto.timingSafeEqual` on a signature), API-key checks (`x-api-key`, bearer-token compare).
Mere *presence* of a token does NOT clear a handler if its result is ignored, it runs after the
sink, or it fails open — confirm the guard's failure path returns/throws before the data access
(Codex). Conversely, *absence* of a known token does not by itself prove "unguarded": global
middleware, a gateway, or a custom guard may apply — when the route→middleware control flow can't
be resolved, that is B2 (`needs-check`), not B1 fatal.

**Public-by-design allowlist (Claude B1).** Route these to `needs-check`, never fatal:
`/api/health`, `/api/webhooks/*` (auth = signature, see above), `/api/auth/login|callback|register|signin|signout`,
`/api/og` / og-image, and public read-only content GETs. Distinguish mutating (POST/PUT/DELETE/PATCH)
from read-only GET in severity — an unguarded mutation is worse than an unguarded public read.

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| B1 | A **mutating** route/controller handler (POST/PUT/DELETE/PATCH) **not** on the public allowlist with no guard token anywhere in its resolvable chain (no session check AND no signature/API-key guard) | `provable` *(structural slam-dunk only)* | Enumerate handlers (Glob `**/api/**`, `**/routes/**`, decorated handlers; **plus** framework entrypoints — see B3). Search the handler body **and** its registering router for any guard token (`requireAuth`, `isAuthenticated`, `getServerSession`, `auth(`, `ctx.session`, `@login_required`, `verifyToken`, `middleware:`, `constructEvent`, `verifyHmac`, `x-api-key`). Confirm the guard's reject path dominates the data access. None resolvable → fire. Read-only GET (not allowlisted) → **serious**, not fatal. |
| B2 | A handler whose auth wiring is **indirect or unresolvable** (guard applied by a framework convention, global middleware array, gateway, env-gated, or custom guard) **or** an allowlisted/ambiguous public route | `needs-check` | Guard not in the handler but a project-wide middleware/convention plausibly covers it, OR the route is on the public-by-design allowlist, OR route→middleware control flow can't be resolved. Emit "couldn't confirm guard on `<route>` — verify middleware coverage." Capped at serious. |
| B3 | A **generic authentication** check accepted for an **admin/tenant** operation without a role/ownership predicate (Codex) | `needs-check` | A handler under an admin/tenant surface (see Nuclei list) has only `if (session)` / `requireAuth` but no role check (`role === 'admin'`, `is_admin`, tenant/org id match). Authn ≠ authz. Emit "authenticated but not authorized — confirm `<route>` checks role/ownership, not just login." Capped at serious. |

**Endpoint extraction beyond directory globs (Codex).** Directory globs miss GraphQL resolvers,
tRPC procedures, Next.js server actions (`"use server"`), WebSocket handlers, gRPC services, and
cloud functions. Add framework-specific extractors rooted at deployable entrypoints so these are
enumerated for B1/B3 (the tRPC/GraphQL `publicProcedure`-where-`protectedProcedure`-needed gap is
the most important given the target stack — see F3).

### C. IDOR / BOLA — Semgrep two-pass heuristic (PASS 2 = ownership-filter taint)

Treated as **inherently high-FP** (Semgrep: 88% FP LLM-alone, ~61% precision hybrid; general
static IDOR >50% FP). Therefore: **only the structural slam-dunk is a hard finding; everything
needing runtime semantics is a `needs-check` manual-review note.** This protects report
signal-to-noise (the #1 failure mode of this category).

**The data-layer gate (Claude C1 — the systemic false-fatal fix).** An id-only query is the
**correct, idiomatic** Supabase/Postgres read *when RLS is enabled* — RLS does the ownership
filtering server-side, so the app legitimately omits the `user_id` predicate. C1 must therefore
cross sections A and C, which the old design never did: a repo with RLS proven-enabled on the
queried table would still get a C1 fatal for the most common Supabase read on earth. Rule:

- If the query goes through a client whose target table has **RLS proven-enabled** (A passed for
  that table) → **DOWNGRADE C1 to needs-check**: "relies on RLS for ownership — confirm the policy
  scopes by `auth.uid()`." Never fatal.
- C1 stays **provable-fatal ONLY** for a **raw SQL / ORM path with no row-level enforcement layer**
  (`pg`, `knex`, `prisma`, `mongoose`, `sequelize`, `drizzle` direct queries) **AND** the handler
  guard (B1) is also absent. That is the only truly slam-dunk case.
- Codex extension: even an id-only raw query is not *proven* IDOR if an ACL helper, a post-query
  ownership check, or a public-resource exemption authorizes it. When ownership could be enforced
  anywhere on the path, it is C2 (`needs-check`), not C1.

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| C1 | A request-supplied id/param flows into a **raw SQL / ORM** read/write (no RLS layer) with **no** ownership/tenant filter, **AND** the handler has no guard (B1 also fires) | `provable` *(raw-SQL/ORM path only; RLS path → C2)* | Trace param → query builder call. If the client is Supabase **and** the table's RLS is proven-enabled (A) → emit C2 instead. If raw `pg`/`knex`/`prisma`/`mongoose`/`sequelize`/`drizzle` with filter referencing **only** the supplied id, no current-user/tenant column anywhere on the path, and no guard → fire. |
| C2 | Param flows into a query whose ownership scoping can't be statically resolved — **including any query on an RLS-enabled table**, dynamic filter, scoping in a helper, ORM default scope, post-query check, or public resource | `needs-check` | Param reaches a query but ownership can't be proven absent. Emit "possible IDOR on `<route>` — confirm the query is scoped to the current user (or that RLS enforces it)." Capped at serious. **Never fatal.** |
| C3 | IDOR through a **service/repository helper** (interprocedural) | `needs-check` | Same-handler tracing misses IDORs where the query lives in a called helper (Codex). When the param reaches a helper whose body builds the query, follow it one hop; if ownership still unresolved → C2/C3 needs-check, not a clear pass. Note the helper to verify. |

### D. Firebase rules — the gap no mainstream OSS covers (over `firestore.rules` / `storage.rules` / `database.rules.json`)

**Read the whole match tree, not a single line (Claude D1, Codex).** Firestore rules are evaluated
allow-if-ANY-matching-rule-grants; a broad `if true` at one path can be a real exposure, but a
naive "enclosing allow" read both false-positives (a more-specific nested match may restrict) and
false-negatives. So: parse the rules file's match-block tree and constant-fold the conditions
(`if true`, `if (true)`, `if 1==1`, a constant helper) across **all** matching blocks. Keep D1
provable-fatal ONLY for a literal always-true allow with **no nested overriding match**. Where
rules call helper functions (`isOwner()`, `hasRole()`) or have nested matches that could override,
downgrade to needs-check.

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| D1 | An `allow` with a constant-true condition (`if true` / `(true)` / `1==1`) on **any** operation, with no nested match that overrides it | `provable` | Grep `firestore.rules`/`storage.rules` for `allow\s+(read\|write\|create\|update\|delete\|list\|get)[^:]*:\s*if\s+(true\|\(true\)\|1\s*==\s*1)`. **Verb set broadened — old `(read\|write)` missed `create,update,delete` (world-writable collection passed) and `list`/`get`.** Then confirm no more-specific nested match restricts the same path. |
| D1c | An `allow` whose condition is a **helper function** or sits under **nested matches** that could override | `needs-check` | Rule references `isOwner()`/`hasRole()`/etc. or a broad path has nested restricting matches. Emit "rule grants broad access at `<path>`; verify nested matches / helper functions actually restrict it." Capped at serious. |
| D2 | Overly broad `match /{document=**}` paired with a constant-permissive `allow` and no overriding nested match | `provable` | Grep `{document=\*\*}` then evaluate the enclosing allow against the whole tree (per above). |
| D3 | Realtime DB `".read": true` / `".write": true` (public DB) | `provable` | Grep `database.rules.json` for `"\.read"\s*:\s*true` / `"\.write"\s*:\s*true`. (Note: the generic `resource.data.userId` fix is Firestore-only and invalid for creates — emit product-/operation-specific fixes; Storage and Realtime DB differ.) |
| D4 | **Client SDK** Firebase used but **no** rules file in repo (rules edited only in console) | `needs-check` | Client SDK (`firebase`/`firebase/firestore`) used, no `*.rules` present. "Couldn't verify rules — check Firebase console." Capped at serious. **Distinguish from Admin SDK:** `firebase-admin` server-only usage does NOT require repository rules (it bypasses rules by design) — do NOT flag a missing rules file for an Admin-SDK-only project (Codex false-blocker fix). |

### E. Privileged-key-to-client = RLS bypass (auth's angle on a secrets finding)

**Primary detection = the secret's SHAPE, not the var name (Claude E1, Codex).** Detecting by env-var
name alone misses a `service_role` JWT hardcoded as a string literal, an opaque `sb_secret_` key, or
a key behind an indirect env alias / bundler config. So: **decode any JWT** found in client-reachable
code/bundles and flag `"role":"service_role"` regardless of how it is named or whether it is in an
env var at all. Consume the `secrets` vertical's concrete secret facts (don't re-detect) and trace
the value into shipped client code. The name-prefix grep is a **secondary** signal.

**Client-public prefix list (Claude E1 — was missing mainstream frameworks).** Expand to:
`NEXT_PUBLIC_`, `VITE_`, `REACT_APP_`, `EXPO_PUBLIC_`, `PUBLIC_` (SvelteKit/Astro), `NUXT_PUBLIC_`,
`GATSBY_`, and `import.meta.env.VITE_`. A `PUBLIC_SUPABASE_SERVICE_ROLE` (SvelteKit) or
`NUXT_PUBLIC_SERVICE` ships the service_role key to the browser — the single most catastrophic
finding in the module, silently dropped by the old prefix list.

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| E1 | Supabase `service_role` key (or any privileged/admin key) exposed to the client: a JWT decoding to `role:"service_role"` in client-reachable code, an `sb_secret_`/admin key, or behind a client-public env prefix | `provable` | **Primary:** decode every JWT in client-reachable code/bundles → flag `role:"service_role"`; match `sb_secret_` opaque keys. **Secondary:** grep the full client-public prefix list above crossed with `SERVICE`/`SERVICE_ROLE`/`ADMIN`. Cross-reference the `secrets` vertical's finding id if already raised (don't double-count). |

### F. JWT / session / app-side authz failures (Claude minor #3, Codex critical — the biggest scope gap)

The most common auth failures in vibe-coded apps had no row. Added as first-class:

| # | Pattern | Tag | Search method |
| --- | --- | --- | --- |
| F1 | Weak/default/hardcoded JWT or session secret (`NEXTAUTH_SECRET` unset or `"secret"`/`"changeme"`, `jwt.sign(payload, "literal")`) — distinct from the secrets vertical (which checks *exposure*, not *weakness*) | `provable` | Grep `jwt.sign(`/`jsonwebtoken` for a string-literal secret arg; check `NEXTAUTH_SECRET`/`SESSION_SECRET`/`JWT_SECRET` for unset, short, or dictionary values. |
| F2 | Unverified JWT decode or `algorithms:['none']` (`jwt.decode()` used for auth instead of `jwt.verify()`; `alg:none` accepted) | `provable` | Grep `jwt.decode(` used in an auth path (no adjacent `jwt.verify`); grep `algorithms:\s*\[\s*['"]none` / `"alg":"none"`. A signature bypass = anyone forges a token. |
| F3 | tRPC `publicProcedure` / GraphQL resolver where a protected one is needed (Codex: huge slice of the target stack, zero coverage) | `needs-check` | Enumerate tRPC procedures and GraphQL resolvers (via the B3 extractors). A `publicProcedure` (or resolver with no auth context check) that performs a mutation or reads user-scoped data → flag. Hard to prove statically → capped at serious. |
| F4 | CORS `Access-Control-Allow-Origin: *` combined with credentialed/authenticated endpoints | `provable` | Grep CORS config for `origin:\s*['"]\*` / `Access-Control-Allow-Origin.*\*` paired with `credentials:\s*true` or cookie-based auth. |
| F5 | Mass-assignment of privileged fields (`update(req.body)` / `create({...req.body})` letting a user set `role`/`is_admin`/`isAdmin`) — app-side write-path twin of A6 | `provable` | Grep ORM update/create calls spreading raw request body into a table that has a `role`/`is_admin`/`is_superuser` column with no field allowlist. Direct privilege escalation. |
| F6 | OAuth `state` parameter not validated (CSRF on the OAuth callback) | `needs-check` | OAuth callback handler that reads the provider response without comparing a stored `state`. Hard to prove the absence statically → needs-check. |

Codex critical "user-writable admin/role predicate = privilege escalation never reaches fatal":
F5 (and A6 when the column is provably user-writable) is **fatal at Launch-ready/Scale** when the
privileged path is reachable — see the severity table.

### Nuclei-style open-admin/debug-surface signatures (feeds B1/B2)

When enumerating handlers, give extra weight to routes/paths matching admin/debug surface and
check whether a guard wraps them: `/admin`, `/dashboard`, `/internal`, `/debug`,
`/actuator`, `/metrics`, `/__debug`, `/dev`, `/test`, Django `/admin/`, Rails `/sidekiq`,
Next.js admin route groups. An unguarded admin/debug route is a distinct, easy-to-confirm,
higher-severity flavor of B1 (see severity table row "Open admin/debug route").

**Path-name alone does not establish sensitivity (Codex high).** A path containing `/dashboard`,
`/metrics`, or `/test` is a *hint*, not proof — derive severity from the data/operations actually
exposed, not the string. A path-only match with no confirmed sensitive sink → **needs-check**, not
a hard finding. Likewise, restrict all calibration/severity signals to **deployable application
paths**: a schema name or route under `fixtures/`, `examples/`, generated files, or dead code must
NOT upgrade a project to Launch-ready (Codex high) — uncertain reachability → needs-check.

---

## 3. Per-tier severity table

Rows = finding type. Cells = `fatal | serious | minor | N-A`. Only `confirmed`/`provable` rows can
be `fatal`; every `needs-check` row is capped at `serious` at all tiers (honesty rule). The
Confidence column makes the provable/needs-check split explicit per row.

| Finding | Hobby / Demo | Launch-ready | Scale / Commercial | Confidence |
| --- | --- | --- | --- | --- |
| A1 Public-schema table, RLS never enabled (real user data) | serious | **fatal** | **fatal** | confirmed |
| A1 Public-schema table, RLS off (no real user data, e.g. demo) | minor | serious | serious | confirmed |
| A2 RLS on, **zero** policies (deny-all — SAFE, just incomplete) | minor | minor | minor | confirmed |
| A3 Policy present but RLS not enabled (table open) | serious | **fatal** | **fatal** | confirmed |
| A4a users/accounts/profiles table GRANTed to anon/public/authenticated | serious | **fatal** | **fatal** | confirmed |
| A4b `GRANT ALL … TO anon` on any table | serious | **fatal** | **fatal** | confirmed |
| A5a `SECURITY DEFINER` callable by anon/authenticated, references user data (live RLS bypass) | serious | **fatal** | **fatal** | confirmed |
| A5b `SECURITY DEFINER`, not exposed to anon/authenticated (`needs-check`) | minor | serious | serious | needs-check |
| A6 RLS policy keyed on user-editable metadata (bypassable authz) | minor | serious | serious | confirmed |
| A7 Supabase used, no migrations — RLS unverifiable (`needs-check`) | minor | serious | serious | needs-check |
| A8 DB client used, no analyzable authz layer (Prisma/Mongo, `needs-check`) | minor | serious | serious | needs-check |
| B1 **Mutating** handler, no guard, not public-allowlisted (provable) | serious | **fatal** | **fatal** | confirmed |
| B1 **Read-only GET** handler, no guard, not public-allowlisted | minor | serious | serious | confirmed |
| Open admin/debug route, no guard (confirmed sensitive sink) | serious | **fatal** | **fatal** | confirmed |
| B2 Guard wiring unconfirmable / public-allowlisted route (`needs-check`) | minor | serious | serious | needs-check |
| B3 Authenticated but not authorized — admin/tenant op, no role/owner check (`needs-check`) | minor | serious | serious | needs-check |
| C1 IDOR slam-dunk: **raw SQL/ORM**, id→query, no ownership filter, no guard (provable) | serious | **fatal** | **fatal** | confirmed |
| C2 Possible IDOR, scoping unresolved or **RLS-enabled table** (`needs-check`) | minor | serious | serious | needs-check |
| C3 IDOR through service/repo helper, interprocedural (`needs-check`) | minor | serious | serious | needs-check |
| D1/D3 Firestore/Realtime constant-true / public rule (no overriding nested match) | serious | **fatal** | **fatal** | confirmed |
| D1c Broad allow via helper fn / nested matches (`needs-check`) | minor | serious | serious | needs-check |
| D2 Recursive `{document=**}` over-broad allow (no overriding match) | serious | **fatal** | **fatal** | confirmed |
| D4 Firebase **client SDK** used, no rules file (`needs-check`) | minor | serious | serious | needs-check |
| E1 service_role / privileged key exposed to client (RLS bypass) | **fatal** | **fatal** | **fatal** | confirmed |
| F1 Weak/default/hardcoded JWT or session secret | minor | **fatal** | **fatal** | confirmed |
| F2 Unverified JWT decode / `alg:none` (signature bypass) | serious | **fatal** | **fatal** | confirmed |
| F3 tRPC `publicProcedure`/GraphQL resolver where protected needed (`needs-check`) | minor | serious | serious | needs-check |
| F4 CORS `*` with credentials/authenticated endpoint | minor | serious | serious | confirmed |
| F5 Mass-assignment of `role`/`is_admin` (user-writable privilege escalation, reachable) | serious | **fatal** | **fatal** | confirmed |
| F6 OAuth `state` not validated (`needs-check`) | minor | serious | serious | needs-check |

Notes:
- **E1** is fatal even at Hobby — a leaked service_role key is exposed the moment the repo is
  shared/pushed and grants total DB access regardless of user count (same logic as a live secret).
- **A2 deny-all is SAFE** (Codex/Claude): RLS on with zero policies blocks *all* access — it does
  not open the table — so it is minor at every tier (flag as incomplete, never as exposure or a
  launch blocker).
- **C1 is fatal only on the raw-SQL/ORM path** (no row-level enforcement layer) AND when the guard
  is also absent. An id-only query on an **RLS-enabled** Supabase table is the idiomatic, correct
  read → C2 needs-check, never fatal (the systemic false-fatal the old design produced).
- **F5 / A6-when-provably-user-writable** reach fatal at Launch-ready+ because a user-writable
  `role`/`is_admin` predicate is direct privilege escalation (Codex critical).
- Public-DB rows (A1/D1/D3) are downgraded for genuine no-data demos but upgrade to fatal the
  instant real user data is detected (detect-overrides-calibration — if the user said "no data" but
  a `users`/`password` table exists, judge at Launch-ready).

**Reporting emphasis when needs-check dominates (Claude minor #2).** When a module's findings are
dominated by `needs-check` (no provable findings but multiple needs-check on core authz — e.g. the
only signal is A7/A8 "Supabase used, no migrations in repo"), the verdict function still caps at
"Not yet", which is correct — but the report MUST lead with the unverifiable surface and state
plainly: *"I could not confirm your data is protected — this is the single most important thing to
verify before launch."* This keeps the severity cap honest while preventing a falsely-reassuring
"Not yet, go check a dashboard" read of a possibly-wide-open DB.

---

## 4. Calibrated examples (2–3)

Three anchors (template contract = 2–3), each pinning a distinct, review-contested judgment: a
provable RLS-off fatal, the raw-vs-RLS C1 boundary (the systemic false-fatal fix), and the
broadened Firestore verb set.

**Example 1 — Supabase migration, RLS never enabled (A1).** Launch-ready, real user data.
```sql
-- supabase/migrations/0001_init.sql
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users,
  body text
);
-- (no ALTER TABLE ... ENABLE ROW LEVEL SECURITY anywhere)
```
→ **fatal** (Launch-ready/Scale) · `confirmed`. A public-schema table with no RLS is readable and
writable by every anon client holding the public anon key — anyone can read every row.

**Example 2 — Raw `pg` query, id→query, no ownership filter, no guard (C1 slam-dunk).** Launch-ready.
```js
app.get("/api/orders/:id", async (req, res) => {        // no requireAuth in chain (B1)
  const { rows } = await pool.query(                      // raw pg — NO row-level layer
    "SELECT * FROM orders WHERE id = $1", [req.params.id]); // only the supplied id; no user_id
  res.json(rows);
});
```
→ **fatal** (Launch-ready/Scale) · `confirmed`. Raw `pg` has no RLS layer, the handler has no guard
(B1), and the query scopes only by the caller-supplied id with no `WHERE user_id = $2` (C1) — any
user reads any order by changing the id. This is the ONLY true slam-dunk: a no-row-level-enforcement
path. **Contrast (the false-fatal the old design produced):** the same line written as
`supabase.from("orders").select("*").eq("id", id)` on a table with RLS **proven-enabled** is the
idiomatic, correct Supabase read — RLS filters server-side — and routes to C2 `needs-check`
("confirm the policy scopes by `auth.uid()`"), **never fatal**.

**Example 3 — Firestore constant-true rule, no overriding match (D1).** Hobby demo, no user data.
```
// firestore.rules
match /{document=**} { allow read, write, create, update, delete: if true; }
```
→ **serious** at Hobby (no real data), **fatal** at Launch-ready/Scale · `confirmed`. The broadened
verb set catches `create,update,delete` (a world-*writable* DB the old `(read|write)` regex missed).
With no nested match restricting any path, the entire database is world-accessible. Upgrades to fatal
the moment real user data is detected. (If the condition were a helper like `isSignedIn()` or a
nested match narrowed it, this would be D1c `needs-check` instead.)

---

## 5. Evidence + fix

Every finding uses the pinned evidence shape `"<path>:<line> — <one-line description>"` plus
`confidence: confirmed | needs-check`. Each finding emits a one-paragraph plain-language
explanation + a **copy-pasteable** fix (Vibe-App-Scanner style — the vibe-coder pastes it straight
into Cursor/Claude). Fix wording adapts to comm level (Q5): senior → terse + exact snippet;
non-technical → plain sentence + the snippet.

| Finding | Evidence example | Copy-pasteable fix |
| --- | --- | --- |
| A1 RLS off | `supabase/migrations/0001_init.sql:3 — table public.messages has no RLS` | `ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;` then `CREATE POLICY "owner can read" ON public.messages FOR SELECT USING (auth.uid() = user_id);` (add per-op policies). |
| A3 policy dead | `...:20 — CREATE POLICY on orders but RLS never enabled` | `ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;` |
| A4a/A4b granted to anon | `...:8 — GRANT ALL ON profiles TO anon (final ACL, no later REVOKE)` | `REVOKE ALL ON public.profiles FROM anon, public, authenticated;` and gate access through RLS policies. |
| A5a SECURITY DEFINER exposed | `db/fn.sql:5 — SECURITY DEFINER fn get_all() has EXECUTE granted to anon (live RLS bypass)` | `REVOKE EXECUTE ON FUNCTION get_all() FROM anon, authenticated;` or drop `SECURITY DEFINER` so caller RLS applies. |
| A6 metadata authz | `policies.sql:14 — policy keys on user_metadata.role (user-writable)` | Move the role to a server-controlled table the user cannot UPDATE; key the policy on that. |
| A8 no analyzable authz | `package.json:12 — prisma used; no SQL migrations / .rules / in-code authz found` | Prisma+Supabase: RLS lives in SQL — add migrations + policies (or verify in the dashboard, A7). Mongo: enforce ownership in every handler (section C). |
| B1 no guard | `app/api/admin/route.ts:1 — POST handler has no auth guard (not allowlisted)` | Wrap with your auth check, e.g. `const session = await getServerSession(); if (!session) return new Response("Unauthorized",{status:401});` |
| B3 authn≠authz | `app/api/admin/users/route.ts:3 — authenticated but no role check on admin op` | After the session check add `if (session.user.role !== "admin") return new Response("Forbidden",{status:403});` |
| C1 IDOR | `api/orders/[id]/route.ts:4 — raw query by id, no owner filter, no guard` | Add ownership scope: `WHERE id = $1 AND user_id = $2` (or move to a client with RLS and scope the policy by `auth.uid()`). |
| D1/D3 public rules | `firestore.rules:2 — allow read,write,create,update,delete: if true` | Replace with operation-specific rules, e.g. `allow read: if request.auth != null && request.auth.uid == resource.data.userId;` and for create `allow create: if request.auth != null && request.auth.uid == request.resource.data.userId;` (Storage/Realtime differ — use product-specific syntax). |
| E1 service_role exposed | `src/lib/db.ts:4 — JWT decodes to role:service_role in client bundle (RLS bypass)` | Remove the service_role key from any client/`PUBLIC_`/`NEXT_PUBLIC_`/`VITE_` var, **rotate it** in the Supabase dashboard, and use only the anon key client-side. |
| F1 weak secret | `.env:2 — NEXTAUTH_SECRET="secret" (default/weak)` | Generate a strong secret (`openssl rand -base64 32`) and set it via env; never ship a literal. |
| F2 unverified JWT | `src/auth.ts:8 — jwt.decode() used for auth (no signature check)` | Use `jwt.verify(token, SECRET, { algorithms: ["HS256"] })`; never `decode` for auth, never accept `alg:none`. |
| F5 mass-assignment | `api/users/update.ts:6 — update({...req.body}) into a table with role column` | Allowlist updatable fields explicitly: `update({ name, email })` — never spread the raw body into a row with `role`/`is_admin`. |
| A7 / A5b / B2 / B3 / C2 / C3 / D1c / D4 / F3 / F6 `needs-check` | `<path>:<line> — couldn't verify <X>; check <dashboard/middleware/helper>` | One concrete thing to check (dashboard RLS toggle, middleware coverage, helper's owner filter, console rules, the procedure's auth context) — phrased as "verify", never asserted. |

Non-technical rephrasing of the same finding (driven by comm_level), e.g. A1:
> "Right now anyone on the internet can read and edit every row in your `messages` table. Paste
> this into your SQL editor to lock it down, then add a rule so each person only sees their own
> rows: `ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;`"

---

## OSS reuse summary (adapt)

- **Splinter (Supabase Postgres Linter):** A1–A6 port its RLS lints to static SQL-migration checks
  (rls_disabled_in_public, policy-without-rls, rls-without-policy, anon-grant, security_definer_view,
  user-metadata authz) — but parsed **sequentially + normalized** (final state, not single-line
  grep) and with **effective ACL/policy** reasoning (RLS-off alone ≠ public; A5a pairs definer with
  an anon EXECUTE grant), per the reviews.
- **Semgrep (Registry + IDOR/BOLA beta):** B (PASS 1 guard-presence) and C (PASS 2 ownership-filter
  taint) mirror its two-pass approach; C is deliberately throttled to slam-dunks-only (raw-SQL/ORM
  path, no RLS layer) because of the documented >50–88% FP rate, with one-hop interprocedural follow
  (C3) and a data-layer gate (RLS-enabled → C2, never C1 fatal).
- **Nuclei:** admin/debug exposed-route signatures feed the B1 "open admin route" weighting —
  path-name is a hint, severity derives from the confirmed sink (Codex).
- **Firebase rules-unit-testing / Fireward:** D pattern-matches constant-true allows (broadened
  verb set) / `{document=**}` / Realtime `.read/.write: true` over the **whole match tree** (nested
  matches + helper fns → needs-check), and distinguishes client SDK from Admin SDK.
- **VibeSecurity / Vibe App Scanner:** the file:line + plain-language + copy-pasteable-fix output
  shape (section 5) and the vibe-coder threat ordering (E1 service_role exposure ranked top).
- **JWT/session/app-side (section F):** weak/forgeable secrets, `jwt.decode`/`alg:none`, tRPC/GraphQL
  public-where-protected, CORS-`*`-with-credentials, and `role`/`is_admin` mass-assignment — the
  mainstream vibe-coded-app failures the original draft omitted (folded from both reviews).

---

## Review fold

Two independent reviews were run on the DRAFT. CLAUDE: overall **revise**. CODEX: overall
**reject**. Both converged on the same core defects; resolutions below.

### Accepted (changed the doc)

| # | Reviewer(s) | Flag | Resolution |
| --- | --- | --- | --- |
| 1 | Claude (fatal) + Codex (critical ×3) | **C1 false-fatals the idiomatic RLS-backed Supabase read** (`.eq("id", id)`); RLS-off ≠ public; "confirmed/zero-ambiguity" is false when live RLS may protect. | Added the **data-layer gate**: C1 crosses sections A↔C. RLS proven-enabled → C2 `needs-check`. C1 stays fatal ONLY for raw `pg`/`knex`/`prisma`/`mongoose`/`sequelize`/`drizzle` with no row-level layer AND no guard. **Example 2 rewritten to raw `pg`** (the only true slam-dunk) with an explicit RLS-path contrast. |
| 2 | Claude (serious) + Codex (critical) | **A4 GRANT regex misses** `authenticated`, non-`users` table names (`profiles`/`accounts`), and bare `GRANT ALL TO anon`; ignores later REVOKE. | Split into **A4a** (users/accounts/profiles table resolved from the section-1 signal, all three roles, final ACL) + **A4b** (`GRANT ALL … TO anon` on any table). Verified misses in `/tmp/test_regex.py`. |
| 3 | Claude (serious) + Codex (critical/high) | **A1/A3 literal `ENABLE ROW LEVEL SECURITY` match misses** unqualified/quoted/lowercase/newline variants and later DISABLE/drop → false fatals on protected tables. | Specified **sequential, normalized parsing** (apply-order, strip quotes, optional `public.`, collapse whitespace, final-state) pinned for determinism. Verified normalized matcher catches all 4 variants. |
| 4 | Claude (serious) | **Prisma/Drizzle/Mongo apps yield zero DB findings** (A-surface is SQL-only); no catch-all. | Added **A8** `needs-check` "DB client used, no analyzable authorization layer," capped at serious, with Prisma→dashboard and Mongo→section-C routing. |
| 5 | Claude (serious) + Codex (critical ×3) | **B1 fatals public-by-design routes**; guard list is session-only (misses HMAC/API-key); absence of token ≠ unguarded (global middleware); presence ≠ guarded (result ignored/fail-open). | Added **public-by-design allowlist** → B2 needs-check; recognized **signature/HMAC/API-key** guards; require the reject path to **dominate** the sink; unresolvable chain → B2. Split mutating (fatal) vs read-only GET (serious). |
| 6 | Claude (serious) + Codex (critical) | **A5 SECURITY DEFINER under-rated** — definer-callable-by-anon is a live RLS bypass (Supabase ERROR-level lint). | Split **A5a** (anon/authenticated EXECUTE + user data → fatal) vs **A5b** (not exposed → needs-check). |
| 7 | Claude (serious) + Codex (critical/high) | **D1 Firebase verb set misses** `create/update/delete/list`; `if true` not provable across nested matches/helpers; single-line grep wrong. | Broadened verbs to `read\|write\|create\|update\|delete\|list\|get` + `(true)`/`1==1`; keep fatal only for constant-true with no overriding nested match; **D1c** needs-check for helper/nested cases; "read the whole match tree." |
| 8 | Claude (serious) | **E1 client-public prefix list misses** SvelteKit/Astro `PUBLIC_`, `NUXT_PUBLIC_`, `GATSBY_`, `import.meta.env.VITE_`; name-only detection misses literal JWTs. | Expanded the prefix list; made **shape-based JWT decode** (`role:service_role`) + `sb_secret_` the **primary** detector, name-prefix secondary. |
| 9 | Claude (minor #3) + Codex (critical) | **Missing mainstream auth failures**: weak/forgeable JWT secret, `jwt.decode`/`alg:none`, tRPC/GraphQL public-where-protected, CORS-`*`+credentials, `role`/`is_admin` mass-assignment, OAuth state. | Added **section F (F1–F6)** with tiered severities; F5 + user-writable A6 reach **fatal at Launch-ready+** (Codex's "privilege escalation never reaches fatal"). |
| 10 | Codex (critical) | **No effective per-role/per-operation policy or privilege-escalation analysis**; `USING (true)`, broad-role policies, user-writable admin predicate. | A6 now resolves write-ability via `WITH CHECK`/column-grant; A2 reclassified (deny-all is safe); F5/A6-user-writable fatal; A5a pairs definer with effective EXECUTE grant. |
| 11 | Codex (high) + Claude (C2) | **IDOR through service/repo helpers** missed (same-handler only). | Added **C3** one-hop interprocedural follow → needs-check. |
| 12 | Codex (high) | **Endpoint enumeration misses** GraphQL/tRPC/server actions/WebSockets/gRPC/cloud functions. | Added **framework-specific extractors** rooted at deployable entrypoints (feeds B1/B3/F3). |
| 13 | Codex (high) | **Path-name alone (`/dashboard`,`/metrics`,`/test`) doesn't establish sensitivity**; fixtures/examples/dead code shouldn't upgrade tier. | Path-only → needs-check; calibration signals restricted to deployable application paths. |
| 14 | Codex (critical) | **Generic authn accepted for admin/tenant ops** without role/ownership. | Added **B3** authn≠authz needs-check. |
| 15 | Codex (high) | **Firebase Admin SDK** wrongly requires repo rules. | D4 distinguishes client SDK (needs rules) from Admin SDK (bypasses rules; no false blocker). |
| 16 | Claude (minor) | **A2 deny-all over-rated** (RLS on, zero policies is safe). | A2 downgraded to **minor at every tier** (incomplete, not exposed). |
| 17 | Claude (minor) | **Needs-check-dominated runs read as falsely-reassuring** "Not yet, go check a dashboard." | Added the **reporting-emphasis rule**: lead with the unverifiable surface, "I could not confirm your data is protected." |
| 18 | Codex (medium) | `"imported AND used"` has no executable definition under dynamic imports/build flags. | Added an **entrypoint-based definition**; reachability-ambiguous → needs-check. |
| 19 | Claude (minor) + Codex (low) | A3 cites invalid Postgres syntax (`ENABLE ROW LEVEL SECURITY <t>`); section 4 had **4 examples** (template = 2–3). | Corrected to normalized `ALTER TABLE <t> … ENABLE ROW LEVEL SECURITY`; **trimmed to 3 examples** (C2-helper anchor folded into table rows + Example 2 contrast). |
| 20 | Codex (high) | "privileged/admin key" undefined; `"if already raised"` order-dependent. | E1 consumes the `secrets` vertical's concrete facts and cross-references its finding id to avoid double-count / order dependence; JWT-shape definition normalizes credential type. |

### Rejected / deferred (with reason)

- **Codex: "use a real PostgreSQL parser / emulator tests / interprocedural taint engine."**
  Out of scope for a v1 **LLM-executed static read** (DESIGN.md locks single-agent, one-shot, no
  external tooling). We adopt the *intent* — normalized sequential parsing, one-hop helper follow,
  effective-ACL reasoning — as LLM instructions, and where certainty genuinely requires a parser we
  **downgrade to needs-check** rather than overclaim. This is the honesty rule, not a capability gap
  we can close in v1.
- **Codex: "BYPASSRLS roles, broad permissive-OR policy composition."** Acknowledged as real but
  rare in vibe-coded repos; folded the high-value slice (A5a, A6 user-writable, A4b) and left
  exhaustive per-role policy algebra as a documented v2 deepening rather than bloat the v1 module.
- **Codex: stable cross-vertical finding IDs.** Owned by SKILL.md's evidence/JSON schema
  (`docs/DESIGN.md` §artifact), not this module; E1 already references the secrets finding id. No
  module-level change needed.
