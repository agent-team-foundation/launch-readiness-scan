# Performance & scale — vertical module design

Key: `performance` · Module file: `references/performance.md`
Status: REVISED (reviews folded) · Date: 2026-06-26

Scope (locked): N+1 queries, no caching, unindexed foreign keys, unbounded queries (including
column over-fetch and deep-offset pagination).

> **CHANGED 2026-07 (defer to `references/performance.md` + SKILL.md):** the shipped module runs a
> **baseline check at EVERY tier** — N+1 / unbounded queries / missing pagination / no caching on
> hot reads whenever assessable code exists — with the deeper load/pooling checks staying
> Scale-only. The "applies ONLY at Scale / skipped below" design below is **superseded**; a
> missing index or unbounded query is a real launch risk even at a few hundred users.

## Research posture (recommendation = adapt, coverage = partial)

We do **not** ship a profiler, a query analyzer, or anything that needs a live DB or live traffic.
This module is an **LLM auditor whose rules are adapted from existing OSS tools**, run over the
single shared static repo read. The product wedge is exactly the gap those tools leave: every
mature N+1 / index tool needs either a **live DB** (Supabase Splinter, pglinter, active_record_doctor)
or **live traffic** (Bullet, Prosopite, Digma). A pre-launch vibe-coder has neither — so we lean
into "static, zero-setup, no DB, no traffic" as the differentiator rather than trying to match
their runtime precision.

What we reuse, verbatim where possible:

- **PostgreSQL wiki "Unindexed foreign keys" query — port its semantics statically.** The detection
  logic is standardized: for every FK constraint defined in a migration/schema file, check whether
  a covering index exists on the child column(s), where the index is **left-prefixed** on the FK
  columns. Splinter and active_record_doctor both reimplement exactly this against a live catalog;
  we run the same check against the schema/migration **files**.
  (https://wiki.postgresql.org/wiki/Unindexed_foreign_keys)
- **Supabase Splinter per-finding output schema — borrowed verbatim.** Splinter emits `name`,
  `level` (ERROR/WARN/INFO), `categories`, `description`, `detail` (the specific failing entity),
  a remediation link, and a `cache_key` for suppressing repeats. It maps almost 1:1 onto our pinned
  `file:line` evidence + tier-severity + plain-fix shape. We collapse `detail` → the evidence
  string, `level` → tier-adjusted severity, and keep `cache_key` semantics for the re-scan diff.
- **active_record_doctor's DB-health detector list — used as a scope-control checklist** (see
  "Scope decisions" below). We adopt its unindexed-FK check and **deliberately exclude** the rest.
  (We do NOT ship its unindexed-soft-delete check in v1 — see Scope kept OUT.)
- **Unbounded-fetch surface patterns** (dev.to/sanmish4) — ORM materializers with no limit and the
  app-side-slicing smell, encoded as LLM cues (see §2C). Also borrow its **data-volume framing for
  severity**: an unbounded `SELECT *` over a wide row at high cardinality moves hundreds of MB per
  query — the same code is harmless at Hobby and serious at Scale. This is part of the justification
  for tier-gating the whole module.
  (https://dev.to/sanmish4/unbounded-data-fetching-a-silent-performance-anti-pattern)
- **Bullet / Prosopite N+1 remediation vocabulary** — the fix language is standardized across the
  ecosystem (`.includes()` for Rails, `select_related`/`prefetch_related` for Django, JOIN/IN batch
  for raw SQL). We reuse it as the plain-language fix.

**Scope kept OUT (deliberate):**
- **Squawk's migration lock-safety rules** (`CONCURRENTLY`, `ACCESS EXCLUSIVE`, column-default
  rewrites) belong to a different vertical — migration **downtime**, not steady-state performance.
  Do **not** conflate "safe to apply" with "performant at scale" or the findings get muddy.
- **active_record_doctor's** extraneous/duplicate indexes and missing-FK-constraint checks — the
  former is a write-perf micro-optimization (out of vertical), the latter is a data-integrity
  concern (belongs to data safety, not scale).
- **Unindexed soft-delete (`deleted_at`) check** — the earlier draft *claimed* to "adopt" this from
  active_record_doctor but never defined a rule, severity row, or example for it (CODEX caught the
  dangling claim). Rather than ship a half-spec'd check, we **drop the claim entirely** for v1; it
  can be added later as its own finding row.
- **Cartesian / multi-join fan-out explosion** (the inverse of N+1) — real but hard to statically
  bound (depends on row counts on both sides); noted as a known gap, not shipped in v1.

## Provenance vs. impact — the two axes (CLAUDE fatal #1, the core correction)

The contract's `confidence` enum (`confirmed | needs-check`) is about **evidence provenance**: can a
static repo read *confirm the fact*? `_TEMPLATE.md` defines `needs-check` as "requires runtime, a
dashboard, or config that lives outside the repo." The earlier draft mis-used it as a second,
different axis — *impact uncertainty* ("visible in code but I can't prove it hurts at scale") — and
blanket-tagged **all four checks `needs-check`**. That silently redefines a shared enum that
secrets/auth/etc. rely on, and tells a downstream consumer "go check your dashboard/runtime" for a
loop that is right there in the source. **A module cannot unilaterally change a shared enum.**

The fix: tag by **provenance**, and let the **per-tier severity table** carry the impact caution
(it already caps everything at `serious`, which is the honesty mechanism the contract intends).

- **N+1 in a loop** — the for/map over a fetched collection with a per-row query is a **statically
  confirmed structural fact** about the source. Nothing lives off-repo. → `confirmed`.
- **Unindexed FK** — split-provenance. The FK declaration and the absence of any `CREATE INDEX` /
  `@@index` in the **repo** are confirmed facts → the *finding* is `confirmed`. BUT the one genuinely
  off-repo sub-case is real: **the live DB may carry an index the repo never declares** (added by
  hand in a console). So the FK check is `confirmed` on the repo evidence, with a `needs-check`
  rider on that single sub-case ("confirm no out-of-band index exists on the live DB").
- **Unbounded query (row-count dependent)** — the missing `LIMIT` is a confirmed static fact, but
  whether the table actually grows large enough to matter is **genuinely not in the repo** (cardinality
  is a runtime property). This is the one check where `needs-check` is honest on the *provenance* axis,
  not just impact. → `needs-check`.
- **Column over-fetch (`SELECT *` / select-all-columns)** — the wide-column select is fully visible in
  source → `confirmed`.
- **Deep-offset pagination** — the `OFFSET <large>` shape is visible, but whether the offset reaches
  pathological depth is a runtime property → `needs-check`.
- **No caching on a hot path** — proving a *local* "no cache wrapper on this call path" is confirmable
  from the read; but whether an **off-repo CDN/edge/gateway cache** fronts it is not. → `needs-check`
  (honest: the mitigation may live outside the repo).

**Honesty about impact lives in the severity table, not in the confidence flag.** Every finding here
is capped at `serious` (never fatal) — that is where "we can't see row counts / live load" is
expressed, exactly as the contract intends.

---

## 1. Applies when

Applies **only when the chosen tier is Scale / Commercial** (thousands+ users, OR charging money,
OR already live at size — including the tier-upgrade path where detected reality bumps a softer
answer to Scale), **AND** the project has a database / data layer that is imported and used
(per detection precedence):

- a DB client that executes queries (pg, mysql2, sqlite3, prisma, drizzle, knex, supabase,
  mongoose/mongodb, SQLAlchemy, Django ORM, ActiveRecord, TypeORM, Sequelize); or
- a schema / migration source (`schema.prisma`, `migrations/*.sql`, Django `migrations/*.py`,
  Rails `db/schema.rb` / `db/migrate/*`, drizzle schema, knex migrations).

*(SUPERSEDED — see the CHANGED note at the top; defer to `references/performance.md`.* The shipped
module runs a **baseline check at every tier**; only the deeper load/pooling analysis is Scale-only.
The original gate below is historical.)* ~~If the tier is Hobby or Launch-ready, the module is
skipped entirely — it does not run, does not emit advisory notes.~~ If the tier is Scale but no
DB/data layer is detected, the deeper Scale analysis is N/A.

When ambiguous (a DB client is imported but query usage is unclear), and the tier is Scale, the
module **applies** and findings are marked `needs-check` — bias toward auditing.

**Determine the DB dialect first (CLAUDE fatal #2 / CODEX).** FK auto-indexing and unbounded-query
semantics differ per engine. Read it from the client/driver and schema before evaluating FK checks:
`pg`/`postgres://`/`schema.prisma provider = postgresql`/Django `postgresql`/Rails `pg` → Postgres;
`mysql2`/`mysql://`/`provider = mysql`/PlanetScale → MySQL; `sqlite3`/`*.sqlite`/`provider = sqlite`
→ SQLite. If the dialect can't be determined, treat FK auto-indexing as **absent** (the unsafe-but-
honest default) and mark that sub-finding `needs-check`.

**N/A wording (verbatim), two cases:**
- Below Scale tier:
  `N/A — Performance & scale (deep load/pooling analysis) is only audited at Scale tier; judged at <tier> level, so the deep pass was not run. (The baseline check runs at every tier — see references/performance.md.)`
- Scale tier, no data layer:
  `N/A — No database or data layer detected (no query-executing client, no schema/migration files); performance & scale not applicable.`

---

## 2. What to look for

Tier-gated to Scale only. Each check carries an explicit **negative-signal (exoneration)** list, and
the rule is **deterministic: emit IFF the positive signature matches AND no negative signal is
present** — no numeric confidence score (CLAUDE serious #1 / CODEX). Per-check `confidence` is tagged
by **provenance** (see "Provenance vs. impact" above), not by a blanket rule.

### A. N+1 query — `confirmed`
- **Positive signature (usage pattern, not pure regex). Match ANY of:**
  1. **In-scope loop form** — a query/collection fetch (`Model.objects.all()`, `findMany`, `.find()`,
     `SELECT …`, a `belongs_to`/relation queryset) assigned to a variable, then a
     `for`/`map`/`forEach`/`each`/comprehension over that variable whose body contains a lazy-load
     relation access (`order.customer.name`, `user.posts`) **or** a per-item query on a recognized
     ORM/DB receiver (see receiver rule below).
  2. **Async-map form** — `Promise.all(items.map(i => db.<query>(i.id)))` / `collection.map(async … =>
     await <query>)`. Concurrent but still 1+N round trips — the canonical Node N+1.
  3. **One-call-deep form** — the per-row query is inside a helper function that is *called* in the
     loop body (not inline). Trace one call level deep.
  4. **Cross-layer form (best-effort)** — a relation access inside a template / serializer / GraphQL
     resolver loop (`{% for %}` touching `obj.relation`, a Rails view partial, a resolver that loads a
     relation per parent). The fetch and the loop live in different files/layers, so single-scope
     matching can't span them — flag as best-effort with a file-scope note (CLAUDE serious #3 / CODEX).
- **Receiver rule (CODEX):** a bare `.find` / `.get` / `.query` / `.fetch` is **not** assumed to be a
  DB op. Require a recognized ORM/DB-client receiver (`db.`, `prisma.`, `Model.objects`, an AR model,
  `repo.`, `session.query`, a Mongo collection) **or** known lazy-loading relation semantics. Generic
  method names on unknown receivers do not match.
- **Lazy-vs-materialized (CODEX):** Django/SQLAlchemy `.all()` and Mongo `.find()` are **lazy** — they
  are N+1-relevant only when the loop *consumes* them (iteration / serialization / `toArray()`). The
  loop itself is the consumption point, so the in-scope form is fine; don't claim N+1 on a lazy
  queryset that is never iterated.
- **Negative signal (exonerate):** the relation is eager-loaded before the loop and the mitigation
  matches the **exact relation and nesting depth** accessed in the loop (`.includes(:customer)` /
  `select_related("customer")` / `prefetch_related` / a JOIN / a batched `WHERE id IN (...)` that
  covers that relation). An eager-load of an *unrelated* relation, or a shallower depth than the loop
  touches, does **not** exonerate (CODEX). Also exonerated: the loop touches only already-fetched
  columns (no relation hop, no query call); the loop is over a small static literal collection.
- **Coverage honesty (§0):** catches the in-scope loop form, the `Promise.all`-map form, and one
  call-level-deep helpers; cross-layer resolver/template N+1 is best-effort. Runtime tools
  (Bullet/Prosopite) exist precisely because the static signature is incomplete — say so.

### B. Unindexed foreign key — `confirmed` (repo evidence) + `needs-check` rider (live-DB index)
- **Source the index from migrations / authoritative schema, not from a model declaration (CODEX).**
  A Rails model `belongs_to`, a Django `ForeignKey` *field*, or a Prisma `@relation` is a **declaration**,
  not proof of a DB index. Infer indexes from: `CREATE INDEX`, Rails migration `add_index` /
  `add_reference …, index: true` / `t.references …, index: true`, `db/schema.rb`, Django migration
  `AddIndex` / `Meta.indexes` / field `db_index=True`, Prisma `@@index([…])` / `@unique` / `@@unique`,
  TypeORM `@Index`. Where both a migration set and a current-schema snapshot exist
  (`db/schema.rb`, `schema.prisma`), **prefer the snapshot** — migrations can drop/rename/reorder
  indexes and the snapshot is the resolved current state (CODEX high). When only migrations exist,
  read them **in order** and honor later `remove_index` / `DROP INDEX` / renames.
- **Per-engine FK auto-index (CLAUDE fatal #2 / CODEX critical ×2). Key the exoneration on
  (declaring tool AND dialect), NOT on "an ORM helper was used":**

  | Engine / declaration | Auto-creates an index on the FK column? |
  | --- | --- |
  | **PostgreSQL** (raw SQL, or Prisma/Django/Rails on Postgres) | **NO** — never. FK column needs an explicit index. |
  | **MySQL / InnoDB** (raw SQL or any ORM on MySQL/PlanetScale) | **YES** — InnoDB auto-creates an FK index if none exists. Don't false-positive these. |
  | **SQLite** | **NO** — not auto-indexed. |
  | **Django `ForeignKey` field** | **YES** — Django sets `db_index=True` on FK fields by default (unless `db_index=False`). True regardless of engine (Django emits the index in the migration). |
  | **Rails `t.references` / `add_reference`** | **YES** — defaults to `index: true` since Rails 5.0 (the migration creates it). |
  | **Rails model `belongs_to`** | **NO** — a model association is not a migration; it creates no index. |
  | **Prisma `@relation`** | **NO** — Prisma does **not** index the underlying FK scalar; you must add `@@index([fkCol])` yourself. (Prisma even *warns* about this.) This is the single most common real-world unindexed-FK bug in JS/TS — do not exonerate it. |

  So: on Postgres/SQLite, a raw-SQL or Prisma FK with no explicit index is a **finding**. On MySQL,
  the same raw-SQL FK is **exonerated** (InnoDB indexed it). Django FK fields and Rails
  `t.references` are exonerated unless `db_index=False` / `index: false`; Rails `belongs_to` with no
  matching migration index is a finding.
- **Index-coverage rule (CLAUDE minor / CODEX high — composite & uniqueness):**
  - An index covers the FK iff the FK column(s) appear as the **contiguous leading prefix** of the
    index column list, **in order**. Single-column FK: the index's first column must equal the FK
    column. A composite index where the FK column is **not first** does NOT exonerate.
  - **Multi-column (composite) FK:** the covering index must be left-prefixed on the **full FK column
    set in declaration order**.
  - **Uniqueness counts uniformly (CODEX):** a primary key, a `UNIQUE` constraint, or a one-to-one
    constraint whose columns form the required leading prefix **does** provide the index — recognize
    PK / unique / explicit-index coverage the same way.
- **Negative signal (exonerate):** a left-prefixed covering index (per the rule above) exists; the FK
  is itself the (or a leading part of the) PK or a unique constraint; the engine auto-indexes this FK
  (MySQL InnoDB; Django FK field; Rails `t.references` with `index` not disabled).
- **Cold-FK note (CODEX medium):** if the schema declares the FK but **no query / cascade / join in
  the repo ever uses it**, the missing index is harmless in practice → downgrade to **minor** rather
  than serious (a hot FK with `WHERE fk = ?` usage stays serious).
- This is the **highest-precision** check — a static structural fact. The finding is `confirmed`; the
  one `needs-check` rider is the out-of-band live-DB index sub-case.

### C. Unbounded query — `needs-check` (cardinality is genuinely off-repo)
- **C1. No-LIMIT materializer (`needs-check`).** ORM materializers with **no limit** consumed into a
  list — `Model.objects.all()`, `.findMany()` with no `take`/`limit`, Mongo `.find()` with no
  `.limit()`, `.all()` (ActiveRecord/SQLAlchemy), `fetchall()`, raw `SELECT` with no
  `LIMIT`/`TOP`/`FETCH FIRST` — **on a table that can grow with usage** (see growth rule below). The
  **app-side slice/sort/filter after a full fetch** (`results[:10]`, `.slice(0, n)`, `sorted(...)[:n]`
  on the materialized result) is *confirming evidence for this same finding*, **not a second finding**
  — model it as an extra evidence location on one deduplicated finding (CODEX medium), not a separate
  severity row.
- **C2. Column over-fetch / `SELECT *` (`confirmed`) — NEW (CLAUDE serious #5).** `SELECT *` /
  fetching all columns (or an ORM default-select-all) on a **wide or growing table** — pulls large
  TEXT/JSON/BLOB columns on every list render. A bandwidth/latency cost **independent of row count**
  and fully visible in source → `confirmed`. minor→serious by how wide/hot the table is.
- **C3. Deep-offset pagination (`needs-check`) — NEW (CLAUDE serious #5 / CODEX high).** `OFFSET <large>
  LIMIT n` (or `.skip(n)` / page-number pagination) that degrades super-linearly as the offset grows —
  the classic "pagination that dies at page 5000." Also: an `offset`/`cursor`/`page` parameter with
  **no finite page size** (`limit`/`take` / framework default page size) is still unbounded (CODEX) →
  treat as C1.
- **Growth rule — a derived fact, not a name list (CLAUDE serious #4 / CODEX medium).** Do NOT classify
  "growing vs bounded" by table-name keywords. **A table is bounded only if there is positive evidence
  it cannot grow with usage:** a fixed enum / CHECK / enum type, a seeds file that fully populates it,
  a small static literal source, or an obvious config/reference role backed by such evidence. **Absent
  that evidence, treat it as potentially growing** and rely on the OTHER negative signals (LIMIT
  present, WHERE on an indexed col with bounded cardinality, aggregate) to suppress. This makes growth
  a derived fact — and is the legitimate reason C1/C3 stay `needs-check` on provenance: cardinality
  really isn't in the repo.
- **Negative signal (exonerate):** a `LIMIT`/`take`/`.limit()` with a finite page size, or
  bounded-page-size pagination, is present; the predicate has **statically bounded cardinality** (a
  `WHERE` on a unique/enum column, or an explicit finite limit) — note that an *indexed* `WHERE` alone
  does **not** bound result size (it can still match every row; CODEX high); the result is aggregated
  (`COUNT`/`SUM`) not materialized row-by-row; the table has positive bounded-cardinality evidence
  (growth rule).

### D. No caching on a hot/expensive path — `needs-check` (weakest signal; bias to silence)
- **Search a LOCAL, provable shape (CLAUDE minor / CODEX high).** An expensive, repeatable read — a
  multi-join query, an aggregate over a growing table, or an external API call — **directly inside a
  request handler with no cache wrapper on that call path in the same module.** Do **not** attempt a
  repo-global "no cache anywhere" proof — proxies / CDNs / gateways / platform caches live outside the
  repo and can't be ruled out from one read.
- **Negative signal (exonerate):** a cache wraps **this** path (`unstable_cache`/`revalidate` on this
  fetch, `Rails.cache.fetch` around this block, a memoized wrapper on this call); an **effective**
  cache header on this response (`Cache-Control: max-age>0` / `s-maxage` — note `no-store` / `private`
  / `max-age=0` provide **no reuse** and do NOT exonerate; CODEX); the data is request-specific /
  uncacheable; the query is already cheap/bounded.
- **Off-repo honesty:** even when nothing local caches it, a CDN/edge cache may front it → `needs-check`,
  with the follow-up "check whether a CDN/edge cache fronts this path."
- **Lowest precision** — "expensive" and "hot" are judgments static reading often gets wrong. Only
  emit when the expense (multi-join/aggregate/external call) **and** the in-handler placement are both
  literally present in the read. When in doubt, **stay silent** — do not pad the report.

> The LLM's reasoning frame for A–D is: **does this code grow super-linearly, or move unbounded data,
> as the dataset grows to the volume the user told us to expect (thousands+)?** Cost-model honesty
> (CODEX medium): N+1 is 1+N round trips (the round-trip count, not raw row work, is the killer);
> an unbounded fetch / `SELECT *` is linear in rows × width but unbounded in absolute size; deep-offset
> and cartesian fan-out are the genuinely super-linear ones. Trace fetch → use; flag only when work or
> data volume grows with the dataset and **no mitigation (eager-load / index / limit / cache) covers
> the exact path.**

---

## 3. Per-tier severity table

Rows = finding type. Cells = `fatal | serious | minor | N-A`. **The Hobby and Launch-ready columns
are all N-A by design** — this module does not run below Scale (the data-volume framing: the same
code is harmless until you have the rows). The whole module exists to express the Scale column.

| Finding | Hobby / Demo | Launch-ready | Scale / Commercial | Confidence |
| --- | --- | --- | --- | --- |
| N+1 query in a loop / `Promise.all`-map over fetched rows | N-A | N-A | **serious** | confirmed (impact: capped serious) |
| Unindexed FK on a **used/hot** FK, dialect does not auto-index (Postgres/SQLite raw-SQL; Prisma `@relation`; Rails `belongs_to` w/o migration index) | N-A | N-A | **serious** | confirmed (repo); live-DB index needs-check |
| Unindexed FK that is **cold** (declared, never queried/cascaded in repo) | N-A | N-A | minor | confirmed (repo) |
| Unbounded no-LIMIT query on a potentially-growing table (slice-after-fetch = extra evidence on this finding) | N-A | N-A | minor | needs-check (cardinality off-repo) |
| `SELECT *` / column over-fetch on a wide or growing table | N-A | N-A | minor | confirmed |
| Deep-offset pagination (or offset/page param with no finite page size) | N-A | N-A | minor | needs-check |
| No caching on a clearly expensive in-handler hot path | N-A | N-A | minor | needs-check (off-repo cache) |

Notes (honesty rule, from DESIGN.md §"Statically provable vs inferred"):
- **Nothing in this module is ever fatal.** Impact at scale can't be runtime-confirmed (row counts,
  in-front cache, real load), so per the honesty rule every finding is **capped at serious** and the
  table never assigns fatal. This cap — not the `confidence` flag — is where impact uncertainty lives
  (CLAUDE fatal #1). Runtime tools earn fatal-grade precision we don't have.
- **`confidence` is tagged by provenance** (can the repo confirm the fact?), not by impact. N+1,
  `SELECT *`, and the repo side of the FK check are `confirmed`; unbounded-no-LIMIT, deep-offset,
  no-caching, and the FK's live-DB-index rider are `needs-check`.
- **Severity asymmetry is intentional (CLAUDE minor / CODEX medium).** The two structurally-provable
  high-precision findings — **N+1** and a **used/hot unindexed FK** — stay **serious** (one of these
  caps the verdict at "Not yet", which is correct: they degrade super-linearly / scan whole tables at
  the exact volume the user expects). The cardinality-/off-repo-dependent guesses — **unbounded
  no-LIMIT, column over-fetch, deep-offset, no-caching, cold FK** — are **minor**, so a single
  uncertain static guess does **not** alone cap the verdict (avoids the "loudest section" failure
  mode). This keeps the section quiet and trusted.
- **Module is skipped, not downgraded to advisory, below Scale.** *(SUPERSEDED — the shipped
  `performance.md` runs a baseline check at EVERY tier: N+1 / unbounded queries / missing pagination
  / no caching on hot reads whenever assessable code exists; deeper load/pooling checks stay
  Scale-only. Defer to `references/performance.md` + SKILL.md.)* The original design skipped the
  module below Scale on the volume-framing argument; that was changed during the launch-readiness
  audit because a missing index or an unbounded query is a real launch risk even at a few hundred users.
- **Workload caveat (CODEX medium, documented limitation):** the Scale gate keys on users + money +
  live-at-size. A launch-ready-tier app with a genuinely large dataset / batch imports / expensive
  queries despite modest user counts will be skipped here. v1 accepts this (the calibration's scale +
  data + money signals are the gate); a future "data volume / workload" calibration signal could
  promote such apps into Scale.

---

## 4. Calibrated examples

**Example 1 — N+1 over fetched orders (Scale).**
```js
const orders = await db.order.findMany()              // routes/dashboard.js:20  (fetch all)
for (const o of orders) {
  const c = await db.customer.findUnique({ where: { id: o.customerId } })  // :22  per-row query
  rows.push(`${o.id} ${c.name}`)
}
```
→ **serious** at Scale (N-A below) · `confidence: confirmed`. A per-row query on a `db.` receiver
inside a loop over a fetched collection — the classic N+1 static signature; 1 + N round trips. No
eager-load (`include`) covering `customer` in the path. The finding is a confirmed fact about the
source; the "serious, not fatal" cap is where the can't-see-load caution lives. Fix:
`findMany({ include: { customer: true } })`. (The `Promise.all(orders.map(o => db.customer.find(...)))`
variant is the same finding — concurrent but still 1+N.)

**Example 2 — unindexed FK, raw SQL on Postgres (Scale).**
```sql
-- migrations/003_orders.sql:5   (provider: postgresql)
CREATE TABLE orders (
  id BIGINT PRIMARY KEY,
  customer_id BIGINT REFERENCES customers(id)   -- FK, no index declared, and orders queried by customer_id
);
```
→ **serious** at Scale · `confidence: confirmed` (repo) + `needs-check` rider (live-DB index). On
**Postgres** a FK is never auto-indexed; no `CREATE INDEX … (customer_id …)` exists in any migration,
and a `WHERE customer_id = ?` query is present in the repo (so the FK is hot). Every such lookup and
cascade full-scans `orders` as it grows. Fix: `CREATE INDEX ON orders (customer_id);`. **Dialect
flips this:** the identical FK on **MySQL/InnoDB** is auto-indexed → **exonerated**. A Rails
`t.references :customer` (index defaults on) → exonerated; a Prisma `@relation` with no `@@index`
→ a finding (Prisma does not auto-index the FK scalar).

**Example 3 — unbounded fetch, slice after fetch as confirming evidence (Scale).**
```python
users = User.objects.all()        # views.py:31  no limit, no bounded-cardinality evidence for User
recent = sorted(users, key=lambda u: u.created_at, reverse=True)[:10]   # :32  slice after full fetch
```
→ **minor** at Scale · `confidence: needs-check`. `.all()` is consumed by the sort, materializing
every user, then ten are kept in Python — the "slice after a full fetch" smell is **confirming
evidence on this one finding** (cited as a second evidence line, not a separate finding). `User` has
no positive bounded-cardinality evidence, so the growth rule treats it as growing. It's `needs-check`
because the actual row count is genuinely off-repo, and **minor** so a single cardinality guess
doesn't cap the verdict. Illustrative arithmetic only (not asserted about the user's schema): at
~200 bytes/row, 700k rows ≈ 140 MB pulled to return ten. Fix:
`User.objects.order_by("-created_at")[:10]` (push limit + sort into the DB on an indexed column).

**Example 4 — `.all()` on a table with bounded-cardinality evidence (exonerated).**
```python
# models.py:4
class Plan(models.Model):
    name = models.CharField(...)
    PLANS = ["free", "pro", "enterprise"]   # fixed enum, fully populated by seeds/plans.py
plans = Plan.objects.all()        # billing.py:8
```
→ **not a finding** · matches the unbounded-materializer pattern, but there is **positive evidence**
`Plan` cannot grow with usage (a fixed enum source + a seeds file that fully populates it). That
evidence — not the name "Plan" — is what exonerates (the growth rule). Without such evidence, a table
literally named `plans` (e.g. a per-tenant pricing-override table) would NOT be exonerated.

---

## 5. Evidence + fix

**Evidence:** the pinned schema verbatim — `"<path>:<line> — <one-line description>"` — plus the
`confidence` flag, tagged **per finding by provenance** (`confirmed` for N+1, `SELECT *`, and the repo
side of the FK check; `needs-check` for unbounded-no-LIMIT, deep-offset, no-caching, and the FK
live-DB-index rider). Data-flow findings (N+1, fetch-then-slice) may carry **multiple ordered evidence
locations** — producer line(s) AND consumer line(s) (CODEX medium) — e.g. the `findMany()` line and the
per-row-query line, or the `.all()` line and the slice line. Cite the query/loop/FK/fetch line; never
paste row data. Phrase the description as the fact plus, for `needs-check`, the off-repo thing to verify.
Reuse Splinter's `detail` field as the specific failing entity (which table, which FK column, which loop).

Examples:
- `routes/dashboard.js:20 — findMany() result fetched; routes/dashboard.js:22 — per-row customer query inside the loop (N+1)` · confidence: confirmed
- `migrations/003_orders.sql:5 — FK orders.customer_id has no declared covering index (Postgres, FK queried in repo); verify no out-of-band index on live DB` · confidence: confirmed (+ needs-check rider)
- `views.py:31 — User.objects.all() no limit on a potentially-growing table; views.py:32 — sliced to 10 after full fetch` · confidence: needs-check
- `api/list.ts:14 — SELECT * on wide table posts (TEXT body pulled on every list render)` · confidence: confirmed
- `api/feed.ts:9 — OFFSET pagination with growing page depth (degrades as offset grows)` · confidence: needs-check

**Fix (one line, written at the user's communication level from Q5).** Fix vocabulary is borrowed
from Bullet/Prosopite/PG-wiki/Splinter so it matches what the ecosystem already says:

| Finding | Non-technical fix line | Senior fix line |
| --- | --- | --- |
| N+1 query | "This asks the database one extra question per row, so 1,000 rows means 1,000+ trips — it'll crawl once you have real users. Load the related data in one go instead." | "Eager-load the exact relation accessed: `.includes(:customer)` (Rails) / `select_related`+`prefetch_related` (Django) / `include`/JOIN / batched `WHERE id IN (...)`. Same fix for the `Promise.all`-map form. Verify with Bullet/Prosopite under load." |
| Unindexed FK | "This link between two tables has no index, so the database scans the whole table to follow it — fine now, slow with lots of rows. Add an index on that column." | "`CREATE INDEX ON child (fk_col);` (left-prefixed; covers single + leading-prefix composite). Postgres/SQLite/Prisma `@relation` don't auto-index FKs; MySQL/InnoDB, Django FK fields, and Rails `t.references` do. Confirm no out-of-band index exists on the live DB (PG-wiki / Splinter / active_record_doctor)." |
| Unbounded query (no LIMIT) | "This loads every single row even when you only need a few — it'll get slower and use more memory as the table grows. Ask only for the rows you need (add a limit / pagination)." | "Push `LIMIT`/pagination (offset or cursor) and sorting/filtering into the query on an indexed column; stop slicing after a full fetch. Confirm the table actually grows." |
| `SELECT *` / over-fetch | "You're loading every column — including big text/image fields — when the list only shows a couple. Select just the columns you display." | "Project only needed columns (avoid `SELECT *` / default-select-all); keep wide TEXT/JSON/BLOB columns off list queries." |
| Deep-offset pagination | "Paging with 'skip the first N' gets slower the deeper you go — page 5,000 crawls. Switch to 'show me rows after the last one I saw'." | "Replace `OFFSET <large>` with keyset/cursor pagination (`WHERE id < :last ORDER BY id LIMIT n`) on an indexed column; ensure every page path has a finite page size." |
| No caching (hot path) | "This redoes the same expensive work on every visit. Save (cache) the result so repeat visits are fast." | "Wrap this in-handler path in a cache (Redis / `unstable_cache` / `Rails.cache.fetch` / effective `Cache-Control: max-age>0`); set a sane TTL/revalidate. Check whether a CDN/edge cache already fronts it." |

Each emitted finding follows the **deterministic rule — positive signature matches AND no negative
signal present** (no numeric score) — and carries its per-finding `confidence` flag. The report states
plainly that impact at scale is a static judgment — the only way to confirm an N+1 or a missing index's
real cost is a runtime profiler (Bullet/Prosopite/Digma) or the live DB (Splinter/pglinter/
active_record_doctor), which a pre-launch scan deliberately doesn't run. When in doubt, **stay silent**
— a quiet, trusted perf section beats a noisy one.

---

## Review fold

Two independent reviews were run on the prior draft. Both returned **revise**. Resolution below.

### CLAUDE review

| # | Severity | Point | Resolution |
| --- | --- | --- | --- |
| 1 | fatal | Module blanket-tags every finding `needs-check`, redefining the shared enum from *evidence provenance* to *impact uncertainty*; N+1 / raw-SQL FK / no-LIMIT SELECT are statically confirmed facts. | **Accepted.** Added "Provenance vs. impact" section; re-tagged by provenance — N+1 / `SELECT *` / FK-repo-side = `confirmed`; only genuinely off-repo sub-cases stay `needs-check` (cardinality, live-DB index, off-repo cache). Impact caution moved entirely to the severity cap. |
| 2 | fatal | Prisma listed as auto-indexing FKs; FALSE — exonerates the most common JS/TS unindexed-FK bug. | **Accepted** (web-verified: Prisma does not index the FK scalar, even warns). Removed Prisma from auto-index list. Replaced "per-ORM-helper" with a **per-(tool AND dialect)** table; added MySQL/InnoDB auto-index (else false-positive), SQLite (no), Django FK (yes), Rails `t.references` (yes) vs `belongs_to` (no). |
| 3 | serious | Invented numeric `confidence ≥ 0.8` gate; contract has no scalar; non-reproducible → violates the determinism invariant. | **Accepted.** Deleted the threshold everywhere. Replaced with the deterministic rule: **emit IFF positive signature matches AND no negative signal present.** |
| 4 | serious | N+1 signature too narrow (misses `Promise.all`-map, resolver/template cross-layer, helper-deep, non-variable fetch). | **Accepted.** Broadened to four positive forms incl. async-map and one-call-deep; cross-layer marked best-effort with file-scope note; added a receiver rule; stated coverage honestly in §0. |
| 5 | serious | Growth/bounded judged by table-name keyword lists — the enumeration anti-pattern; flips emit/exonerate. | **Accepted.** Replaced name lists with the **growth rule**: bounded only on *positive evidence* (enum/CHECK/seeds/static source); absent that, treat as growing and suppress via other negatives. Example 4 rewritten to exonerate on evidence, not the name "Plan." |
| 6 | serious | Scope says "unbounded" but only covers no-LIMIT; misses `SELECT *` over-fetch and deep-offset pagination. | **Accepted.** Added C2 (`SELECT *` / column over-fetch, `confirmed`) and C3 (deep-offset, `needs-check`) with severity rows + fix lines. Cartesian fan-out noted as a known out-of-v1 gap in §0. |
| 7 | minor | Four serious findings + "any serious caps verdict" makes this the loudest section; a single misclassification flips Ready→Not yet. | **Accepted.** Only N+1 and **used/hot** unindexed-FK stay serious; unbounded/over-fetch/deep-offset/no-caching/cold-FK are **minor**. Asymmetry documented in §3 notes. |
| 8 | minor | Check D requires a repo-global "no cache anywhere" negative proof — not mechanical. | **Accepted.** Scoped D to a **local** in-handler no-cache-wrapper shape; dropped the global absence proof; kept `needs-check` for the off-repo CDN/edge case with a verify follow-up. |
| 9 | minor | FK composite-index ordering underspecified; multi-column FK + ORM index order unclear. | **Accepted.** Added the explicit leading-contiguous-prefix rule, multi-column FK rule, and uniqueness-counts-as-index rule, with a leading-vs-non-leading note in §2B and Example 2. |
| 10 | minor | dev.to URL truncated with `...`; 140 MB figure asserted as a constant without the row-width assumption. | **Accepted.** Fixed the URL; reframed 140 MB as illustrative arithmetic ("~200 bytes/row × 700k") in §0 and Example 3, explicitly not asserted about the user's schema. |

### CODEX review

| Severity | Point(s) | Resolution |
| --- | --- | --- |
| critical | Prisma relations treated as auto-indexed → misses unindexed Postgres FKs. | **Accepted** — same fix as CLAUDE #2 (require explicit `@@index` unless the dialect guarantees one). |
| critical | Rails model `belongs_to` ≠ an index → false negatives. | **Accepted.** Index inferred only from migrations / authoritative schema, never from a model `belongs_to`/field declaration (§2B). |
| high | Searching all migrations ignores dropped/renamed/reordered indexes and execution order. | **Accepted.** Prefer the current-schema snapshot (`db/schema.rb`, `schema.prisma`); when only migrations exist, read in order and honor `remove_index`/`DROP INDEX`/renames. |
| high | Variable-assignment N+1 signature misses comprehensions / resolvers / callbacks / helper-hidden queries. | **Accepted** — broadened forms incl. one-call-deep + cross-layer (same as CLAUDE #4). (Full interprocedural data-flow tracing noted as best-effort, not a v1 guarantee.) |
| high | Generic `.find/.query/.get/.fetch` and relation-property access aren't necessarily DB ops. | **Accepted.** Added the **receiver rule** — require a recognized ORM/DB receiver or known lazy-loading semantics. |
| high | Any JOIN/eager-load/`IN` can wrongly exonerate an unrelated/incomplete relation. | **Accepted.** Exoneration must match the **exact relation and nesting depth** accessed in the loop. |
| high | Django/AR `.all()` and Mongo `.find()` are lazy, not materializers. | **Accepted.** Added the lazy-vs-consumption note (N+1-relevant only when iterated/serialized; for C1 the consumption is the slice/list). |
| high | An indexed `WHERE` doesn't bound cardinality. | **Accepted.** Exonerate only predicates with **statically bounded cardinality** (unique/enum/finite limit), not merely "indexed." |
| high | `offset`/`cursor`/`page` with no finite page size is still unbounded. | **Accepted.** Stated in C3 — such a param routes to C1 (unbounded) unless a finite page size exists. |
| high | Postgres index semantics applied to MySQL/SQLite. | **Accepted.** "Determine dialect first" added to §1; per-engine FK auto-index table in §2B. |
| high | Unique / one-to-one constraints can supply the index but weren't listed. | **Accepted.** Uniformly recognize PK / unique / one-to-one / explicit-index coverage. |
| high | Composite-FK coverage & column ordering underspecified. | **Accepted** — same as CLAUDE #9. |
| high | "No caching anywhere" not statically provable. | **Accepted** — same as CLAUDE #8 (local mitigation only; name the runtime cache to verify). |
| high | Any cache header exonerates; `private`/`no-store`/`max-age=0` give no reuse. | **Accepted.** Exonerate only on an **effective** cache directive on this path; non-reuse headers do not exonerate. |
| medium | Homepage/list/dashboard naming ≠ traffic; "clearly expensive" has no static threshold. | **Accepted (partial).** D now requires the expense (multi-join/aggregate/external call) to be **literally present**; handler placement is local, not name-vibe. Exact traffic remains unknowable → kept minor + `needs-check`. |
| medium | Every suspected unindexed FK becomes serious and blocks the verdict even when cold. | **Accepted.** Cold FK (declared, never queried/cascaded) downgraded to **minor**; only used/hot FK stays serious. |
| medium | "Super-linear" mislabels patterns that are linear in row count. | **Accepted.** Added the cost-model note: N+1 = 1+N round trips; unbounded/`SELECT *` = linear-but-unbounded-size; deep-offset & cartesian = the genuinely super-linear ones. |
| medium | Scale-only gating misses launch-ready apps with large datasets / batch / expensive queries. | **Accepted as documented limitation** (§3 workload caveat). v1 gates on scale+data+money; a future workload signal could promote such apps. |
| medium | General unbounded fetch and app-side slice/sort are one detection but two severity rows → duplicate reports. | **Accepted.** Collapsed to one deduplicated finding; the slice/sort is **confirming evidence** on it, not a separate row (removed the second row). |
| medium | One pinned line can't substantiate producer+consumer data-flow findings. | **Accepted.** §5 now allows **multiple ordered evidence locations** for data-flow findings. |
| medium | "Emit at confidence ≥ 0.8" has no rubric an LLM can apply. | **Accepted** — same as CLAUDE #3 (deleted; deterministic signal rule). |
| medium | Doc claims to adopt unindexed soft-delete detection but defines no such check. | **Accepted.** Dropped the dangling claim from §0; not shipped in v1 (can be added later as its own row). |
| low | Four examples exceed the contract's 2–3. | **Accepted (kept 4, noted).** The contract says 2–3; we keep four because they cover a finding, a dialect-flip exoneration, a data-flow multi-evidence case, and an evidence-based exoneration — each pins a distinct judgment. Flagged here as a deliberate, minor over-count. |

**Rejected / no change:** none outright rejected. Two are bounded as **documented v1 limitations**
rather than full fixes: full interprocedural data-flow tracing (CODEX high — we ship one-call-deep +
best-effort cross-layer, not arbitrary depth) and the workload-vs-users gating gap (CODEX medium —
documented caveat, no new calibration signal in v1). The four-example over-count (CODEX low) is kept
deliberately.
