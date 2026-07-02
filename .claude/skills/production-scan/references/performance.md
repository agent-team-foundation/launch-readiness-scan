# Performance & scale (`key: performance`)

Evidence shape (pinned in SKILL.md, used verbatim): `"<path>:<line> — <one-line description>"`
plus `confidence: confirmed | needs-check`. Data-flow findings (N+1, fetch-then-slice) may carry
**multiple ordered evidence locations** — producer line(s) AND consumer line(s). Cite the
query/loop/FK/fetch line; **never paste row data**.

**`confidence` is tagged by provenance, not impact.** `confirmed` = the fact is confirmable from a
static repo read. `needs-check` = a sub-fact genuinely lives off-repo (live row counts, a live-DB
index the schema never declares, an off-repo CDN/edge cache). Impact uncertainty ("we can't see real
load") is NOT expressed in the flag — it is expressed by the **severity cap: nothing here is ever
fatal; everything caps at `serious`.** Do not blanket-tag everything `needs-check`.

**Deterministic rule (no numeric score):** emit a finding **IFF the positive signature matches AND no
negative signal is present.** Two runs of the same repo at the same tier must yield the same findings.

---

## 1. Applies when

**Performance applies at EVERY tier.** A **baseline performance check** — obvious N+1, unbounded /
no-LIMIT queries, blocking hot paths, missing pagination, no caching on hot reads — runs at Hobby,
Launch-ready, AND Scale **whenever the relevant code exists**, regardless of tier. The module must
always produce a subscore; **tier alone must NOT force `n/a`.** The **deeper scale-only checks** (load
behaviour under real volume, connection-pooling depth, and the other Scale-gated rows in §3) stay
gated to Scale — but the baseline runs everywhere.

The baseline requires that a database / data layer (or a comparable hot path) is imported AND used:

- a query-executing DB client (pg, mysql2, sqlite3, prisma, drizzle, knex, supabase,
  mongoose/mongodb, SQLAlchemy, Django ORM, ActiveRecord, TypeORM, Sequelize); or
- a schema / migration source (`schema.prisma`, `migrations/*.sql`, Django `migrations/*.py`, Rails
  `db/schema.rb` / `db/migrate/*`, drizzle schema, knex migrations).

When ambiguous (a DB client is imported but query usage is unclear), the module **applies** and
findings are marked `needs-check` — bias toward auditing.

The module may still be **`n/a` only** when there is genuinely **no assessable surface** — a pure
static site, no data layer, and no hot path. It must **never** be `n/a` purely because the tier is
below Scale.

**Determine the DB dialect FIRST** (FK auto-indexing differs per engine — §2B). Read it from the
client/driver + schema: `pg`/`postgres://`/Prisma `provider = postgresql`/Django `postgresql`/Rails
`pg` → **Postgres**; `mysql2`/`mysql://`/`provider = mysql`/PlanetScale → **MySQL**; `sqlite3`/
`*.sqlite`/`provider = sqlite` → **SQLite**. If the dialect can't be determined, treat FK
auto-indexing as **absent** and mark that sub-finding `needs-check`.

**N/A wording (verbatim) — only when there is no assessable surface, NEVER because tier < Scale:**
- No assessable surface (any tier):
  `N/A — No database or data layer detected (no query-executing client, no schema/migration files) and no hot path; performance not applicable.`

The baseline runs at Hobby and Launch-ready too — it does not emit an "only at Scale" N/A note. Only
the deeper Scale-gated checks (§3) are withheld below Scale; the baseline always produces a subscore.

## 2. What to look for

Each check lists its positive signature, negative signals (exonerations), and per-finding
`confidence`. **Provable vs. needs-check is by provenance** (above).

### A. N+1 query — `confirmed` (impact capped at serious)
**Positive signature — match ANY form:**
1. **In-scope loop** — a fetch (`Model.objects.all()`, `findMany`, `.find()`, `SELECT …`, a relation
   queryset) assigned to a variable, then a `for`/`map`/`forEach`/`each`/comprehension over it whose
   body has a lazy-load relation access (`order.customer.name`, `user.posts`) **or** a per-item query.
2. **Async-map** — `Promise.all(items.map(i => db.<query>(i.id)))` / `collection.map(async … => await
   <query>)`. Concurrent but still 1+N round trips.
3. **One-call-deep** — the per-row query is inside a helper *called* in the loop body (trace one call
   level deep), not inline.
4. **Cross-layer (best-effort)** — a relation access inside a template / serializer / GraphQL resolver
   loop (`{% for %}` touching `obj.relation`, a Rails partial, a per-parent resolver). Fetch and loop
   live in different files → flag best-effort with a file-scope note.

**Receiver rule:** a bare `.find`/`.get`/`.query`/`.fetch` is NOT assumed to be a DB op. Require a
recognized ORM/DB receiver (`db.`, `prisma.`, `Model.objects`, an AR model, `repo.`, `session.query`,
a Mongo collection) **or** known lazy-load relation semantics. Generic names on unknown receivers
don't match.

**Lazy note:** Django/SQLAlchemy `.all()` and Mongo `.find()` are lazy — N+1-relevant only when the
loop iterates/serializes them (the loop is the consumption). Don't flag a queryset never iterated.

**Negative signal (exonerate):** the relation is eager-loaded before the loop AND the mitigation
matches the **exact relation + nesting depth** accessed (`.includes(:customer)` / `select_related("customer")`
/ `prefetch_related` / a JOIN / batched `WHERE id IN (...)` covering that relation). An eager-load of
an *unrelated* relation, or shallower depth than the loop touches, does NOT exonerate. Also: the loop
touches only already-fetched columns (no relation hop/query); the loop is over a small static literal.

**Coverage honesty:** catches the in-scope loop, `Promise.all`-map, and one-call-deep forms;
cross-layer resolver/template is best-effort. Runtime tools (Bullet/Prosopite) exist because the
static signature is incomplete.

### B. Unindexed foreign key — `confirmed` (the verdict-relevant claim is the repo-side structural fact)
**Search:** parse schema/migration files for FK constraints — `REFERENCES`, `FOREIGN KEY`, Prisma
`@relation`/`fields:`, Rails `add_reference`/`t.references`, Django `ForeignKey`/`OneToOneField`,
TypeORM `@ManyToOne`/`@JoinColumn`. **Source the INDEX from migrations / authoritative schema, NOT
from a model declaration** — a Rails `belongs_to`, a Django `ForeignKey` *field*, or a Prisma
`@relation` is a declaration, not proof of a DB index. Infer indexes from: `CREATE INDEX`, Rails
`add_index`/`add_reference …, index: true`/`db/schema.rb`, Django migration `AddIndex`/`Meta.indexes`/
field `db_index=True`, Prisma `@@index([…])`/`@unique`/`@@unique`, TypeORM `@Index`. **Prefer a
current-schema snapshot** (`db/schema.rb`, `schema.prisma`) over migrations; when only migrations
exist, read **in order** and honor later `remove_index`/`DROP INDEX`/renames.

**Per-engine FK auto-index — key the exoneration on (declaring tool AND dialect):**

| Engine / declaration | Auto-indexes the FK column? |
| --- | --- |
| **PostgreSQL** (raw SQL, or any ORM on Postgres) | **NO** — never. |
| **MySQL / InnoDB** (raw SQL or any ORM on MySQL/PlanetScale) | **YES** — InnoDB auto-creates an FK index. Don't false-positive. |
| **SQLite** | **NO**. |
| **Django `ForeignKey` field** | **YES** — `db_index=True` by default (unless `db_index=False`). |
| **Rails `t.references` / `add_reference`** | **YES** — `index: true` default since Rails 5.0. |
| **Rails model `belongs_to`** | **NO** — a model association is not a migration. |
| **Prisma `@relation`** | **NO** — does NOT index the FK scalar; needs explicit `@@index([fkCol])`. (Prisma warns.) The most common JS/TS unindexed-FK bug — do not exonerate. |

**Index-coverage rule:** an index covers the FK iff the FK column(s) are the **contiguous LEADING
prefix** of the index, in order. Single-col FK: the index's first column = the FK column. A composite
index where the FK column is **not first** does NOT exonerate. Composite (multi-col) FK: the index
must be left-prefixed on the full FK column set in declaration order. **PK / `UNIQUE` / one-to-one
constraints count as the index** when their columns form that leading prefix.

**Negative signal (exonerate):** a left-prefixed covering index (or PK/unique) per the rule exists;
the engine auto-indexes this FK (MySQL InnoDB; Django FK field; Rails `t.references` with `index` not
disabled).

**Cold-FK rule:** if the FK is declared but **no query / cascade / join in the repo uses it**, the
missing index is harmless in practice → **minor**. A used/hot FK (`WHERE fk = ?`, join, cascade in
repo) → **serious**.

Highest-precision check (a static structural fact) → **one confidence: `confirmed`** (the
verdict-relevant claim is the repo-side missing index, fully visible statically). The live-DB rider —
"the live DB may carry an index the repo never declares" — is **not a second confidence**; fold it into
the evidence text (`"…; verify no out-of-band index on the live DB"`). Never write
`confirmed + needs-check rider` as the confidence value.

### C. Unbounded query — mostly `needs-check` (cardinality is genuinely off-repo)
- **C1. No-LIMIT materializer (`needs-check`).** `Model.objects.all()`, `.findMany()` with no
  `take`/`limit`, Mongo `.find()` with no `.limit()`, `.all()` (AR/SQLAlchemy), `fetchall()`, raw
  `SELECT` with no `LIMIT`/`TOP`/`FETCH FIRST`, consumed into a list — **on a table that can grow**
  (growth rule below). An **app-side slice/sort/filter after the full fetch** (`results[:10]`,
  `.slice(0,n)`, `sorted(...)[:n]`) is **confirming evidence on THIS finding** (a second evidence
  line), **not a separate finding**.
- **C2. `SELECT *` / column over-fetch (`confirmed`).** `SELECT *` / select-all-columns / ORM
  default-select-all on a **wide or growing table** — pulls large TEXT/JSON/BLOB columns on every list
  render. A cost independent of row count, fully visible → `confirmed`. minor.
- **C3. Deep-offset pagination (`needs-check`).** `OFFSET <large> LIMIT n` / `.skip(n)` / page-number
  pagination that degrades as offset grows. Also: an `offset`/`cursor`/`page` param with **no finite
  page size** is still unbounded → treat as C1.

**Growth rule (a derived fact, NOT a name list):** a table is bounded **only if there is positive
evidence it cannot grow** — a fixed enum / CHECK / enum type, a seeds file that fully populates it, a
small static literal source. **Absent that evidence, treat it as potentially growing** and rely on the
other negatives (LIMIT, bounded-cardinality WHERE, aggregate) to suppress. (This is why C1/C3 stay
`needs-check`: real cardinality isn't in the repo.)

**Negative signal (exonerate):** a `LIMIT`/`take`/`.limit()` with a finite page size, or
bounded-page-size pagination; the predicate has **statically bounded cardinality** (a `WHERE` on a
unique/enum column, or a finite limit) — an *indexed* `WHERE` alone does **not** bound result size; an
aggregate (`COUNT`/`SUM`) not materialized row-by-row; positive bounded-cardinality evidence (growth
rule).

### D. No caching on a hot/expensive path — `needs-check` (weakest; bias to silence)
**Search a LOCAL shape:** an expensive, repeatable read — a multi-join query, an aggregate over a
growing table, or an external API call — **directly inside a request handler with no cache wrapper on
that call path in the same module.** Do NOT attempt a repo-global "no cache anywhere" proof (CDNs /
gateways / platform caches live off-repo).

**Negative signal (exonerate):** a cache wraps **this** path (`unstable_cache`/`revalidate` on this
fetch, `Rails.cache.fetch` around this block, a memoized wrapper); an **effective** cache header on
this response (`Cache-Control: max-age>0` / `s-maxage`) — `no-store`/`private`/`max-age=0` give **no
reuse** and do NOT exonerate; the data is request-specific/uncacheable; the query is already
cheap/bounded. Even when nothing local caches it, an off-repo CDN/edge cache may front it → keep
`needs-check` with a "check whether a CDN/edge cache fronts this" follow-up.

**Only emit** when the expense (multi-join/aggregate/external call) AND the in-handler placement are
both literally present. When in doubt, **stay silent**.

> Reasoning frame for A–D: does this grow super-linearly, or move unbounded data, as the dataset grows
> to the volume the user expects (thousands+)? Cost model: N+1 = 1+N round trips (round-trip count is
> the killer); unbounded fetch / `SELECT *` = linear-in-rows but unbounded absolute size; deep-offset
> and cartesian fan-out are the genuinely super-linear ones. Flag only when work/data grows with the
> dataset and **no mitigation (eager-load / index / limit / cache) covers the exact path.** Cartesian
> multi-join fan-out is a known gap, not shipped in v1.

## 3. Per-tier severity table

Baseline findings (N+1, unbounded/no-LIMIT, over-fetch, deep-offset, no-caching, hot/cold FK) are
scored at **every** tier. Only the deeper Scale-only checks are withheld below Scale.

| Finding | Hobby / Demo | Launch-ready | Scale / Commercial | Confidence |
| --- | --- | --- | --- | --- |
| N+1 query in a loop / `Promise.all`-map over fetched rows | minor | **serious** | **serious** | confirmed |
| Unindexed FK that is **used/hot**, dialect doesn't auto-index (Postgres/SQLite raw-SQL; Prisma `@relation`; Rails `belongs_to` w/o migration index) | minor | **serious** | **serious** | confirmed (live-DB rider folded into evidence) |
| Unindexed FK that is **cold** (declared, never queried/cascaded in repo) | minor | minor | minor | confirmed |
| Unbounded no-LIMIT query on a potentially-growing table (slice-after-fetch = extra evidence, not a new finding) | minor | minor | minor | needs-check |
| `SELECT *` / column over-fetch on a wide or growing table | minor | minor | minor | confirmed |
| Deep-offset pagination (or offset/page param with no finite page size) | minor | minor | minor | needs-check |
| No caching on a clearly expensive in-handler hot path | minor | minor | minor | needs-check |

Tier rule (`references/tiers.md`): the **baseline runs at every tier**; only the deeper Scale-only
checks (load behaviour, connection-pooling depth) are withheld below Scale. At Hobby the same code is
lower-stakes (fewer rows), so the two high-precision structural findings soften to `minor`; they rise
to `serious` at Launch-ready and Scale. Honesty notes:
- **Nothing here is ever fatal.** Real impact (row counts, in-front cache, live load) can't be
  confirmed statically → every finding **caps at serious**. The cap — not the `confidence` flag — is
  where impact uncertainty lives.
- **Severity asymmetry is intentional.** At Launch-ready and Scale, only the two high-precision
  structural findings — **N+1** and a **used/hot unindexed FK** — are serious (either caps the verdict
  at "Not yet", which is correct). The cardinality-/off-repo-dependent guesses (unbounded no-LIMIT,
  over-fetch, deep-offset, no-caching, cold FK) are **minor**, so a single uncertain guess doesn't
  alone cap the verdict — keeps the section quiet and trusted. At Hobby every baseline finding is
  `minor` (lower stakes, fewer rows) but the section still runs and produces a subscore.
- **Workload caveat:** because the baseline runs at every tier, a Launch-ready app with a genuinely
  large dataset / batch imports despite modest users is still audited here; only the deeper Scale-only
  checks (load behaviour, connection-pooling depth) wait for the Scale gate.

## 4. Calibrated examples

**A — N+1 over fetched orders → serious at Scale (`confirmed`).**
```js
const orders = await db.order.findMany()              // routes/dashboard.js:20  fetch all
for (const o of orders) {
  const c = await db.customer.findUnique({ where: { id: o.customerId } })  // :22  per-row query
}
```
Per-row query on a `db.` receiver inside a loop over a fetched collection — 1+N round trips, no
`include: { customer: true }` in the path. **serious (N-A below)**, `confidence: confirmed`; the
"serious not fatal" cap carries the can't-see-load caution. The `Promise.all(orders.map(o =>
db.customer.find(...)))` variant is the same finding. Fix: `findMany({ include: { customer: true } })`.

**B — unindexed FK, raw SQL on Postgres → serious at Scale (`confidence: confirmed`).**
```sql
-- migrations/003_orders.sql:5   (provider: postgresql; orders queried by customer_id elsewhere)
CREATE TABLE orders (
  id BIGINT PRIMARY KEY,
  customer_id BIGINT REFERENCES customers(id)   -- FK, no CREATE INDEX anywhere
);
```
Postgres never auto-indexes FKs; no covering left-prefixed index in any migration; a
`WHERE customer_id = ?` exists in repo → the FK is **hot**. → **serious**, `confidence: confirmed`
(the live-DB rider — "verify no out-of-band index on the live DB" — rides in the evidence text, not a
second confidence). Fix: `CREATE INDEX ON orders (customer_id);`. **Dialect
flips it:** the same FK on **MySQL/InnoDB** is auto-indexed → exonerated; Rails `t.references :customer`
→ exonerated; Prisma `@relation` with no `@@index` → a finding. If `customer_id` were never queried →
**minor** (cold FK).

**C — unbounded fetch, slice as confirming evidence → minor at Scale (`needs-check`).**
```python
users = User.objects.all()        # views.py:31  no limit, no bounded-cardinality evidence
recent = sorted(users, key=lambda u: u.created_at, reverse=True)[:10]   # :32  slice after full fetch
```
`.all()` is consumed by the sort, materializing every user, then ten are kept in Python — the slice is
**confirming evidence on this one finding** (second evidence line), not a separate finding. `User` has
no bounded-cardinality evidence → growth rule treats it as growing. → **minor**, `confidence:
needs-check` (real row count is off-repo). Illustrative only (not asserted about the user's schema):
~200 bytes/row × 700k ≈ 140 MB to return ten. Fix:
`User.objects.order_by("-created_at")[:10]` (push limit+sort into the DB on an indexed column).

**D — `.all()` on a table with bounded-cardinality evidence → not a finding.**
```python
class Plan(models.Model):  # models.py:4
    PLANS = ["free", "pro", "enterprise"]   # fixed enum, fully populated by seeds/plans.py
plans = Plan.objects.all()  # billing.py:8
```
Matches the unbounded-materializer pattern, but there is **positive evidence** `Plan` cannot grow (a
fixed enum + a seeds file that fully populates it). That evidence — **not the name "Plan"** —
exonerates (growth rule). A table literally named `plans` that is a per-tenant override table (no such
evidence) would NOT be exonerated.

## 5. Evidence + fix

Pinned shape: `"<path>:<line> — <desc>"` + **exactly one** `confidence` per finding, tagged by
provenance of the verdict-relevant claim (`confirmed`: N+1, `SELECT *`, unindexed FK — the FK's
live-DB rider is folded into the evidence text, NOT a second confidence · `needs-check`: unbounded
no-LIMIT, deep-offset, no-caching). Data-flow findings carry **multiple ordered evidence locations**
(producer + consumer). Never paste row data. For `needs-check`, name the off-repo thing to verify.

Examples:
- `routes/dashboard.js:20 — findMany() result fetched; routes/dashboard.js:22 — per-row customer query inside the loop (N+1)` · `confidence: confirmed`
- `migrations/003_orders.sql:5 — FK orders.customer_id has no declared covering index (Postgres, FK queried in repo); verify no out-of-band index on live DB` · `confidence: confirmed` (the live-DB rider lives in the evidence text, not a second confidence)
- `views.py:31 — User.objects.all() no limit on a potentially-growing table; views.py:32 — sliced to 10 after full fetch` · `confidence: needs-check`
- `api/list.ts:14 — SELECT * on wide table posts (TEXT body pulled on every list render)` · `confidence: confirmed`
- `api/feed.ts:9 — OFFSET pagination with growing page depth (degrades as offset grows)` · `confidence: needs-check`

Fixes (phrased at Q5 comm-level):

| Finding | Non-technical | Senior |
| --- | --- | --- |
| N+1 query | "This asks the database one extra question per row — 1,000 rows means 1,000+ trips. It'll crawl with real users. Load the related data in one go." | "Eager-load the exact relation accessed: `.includes(:customer)` / `select_related`+`prefetch_related` / `include`/JOIN / batched `WHERE id IN (...)`. Same fix for the `Promise.all`-map form. Verify with Bullet/Prosopite under load." |
| Unindexed FK | "This link between two tables has no index, so the DB scans the whole table to follow it — fine now, slow with lots of rows. Add an index on that column." | "`CREATE INDEX ON child (fk_col);` (left-prefixed; covers single + leading-prefix composite). Postgres/SQLite/Prisma `@relation` don't auto-index FKs; MySQL/InnoDB, Django FK fields, Rails `t.references` do. Confirm no out-of-band index on the live DB." |
| Unbounded (no LIMIT) | "This loads every row even when you need a few — slower and more memory as the table grows. Ask only for the rows you need (limit / pagination)." | "Push `LIMIT`/pagination and sort/filter into the query on an indexed column; stop slicing after a full fetch. Confirm the table actually grows." |
| `SELECT *` / over-fetch | "You're loading every column — including big text/image fields — when the list shows a couple. Select just the columns you display." | "Project only needed columns (no `SELECT *`/default-select-all); keep wide TEXT/JSON/BLOB columns off list queries." |
| Deep-offset pagination | "Paging by 'skip the first N' gets slower the deeper you go — page 5,000 crawls. Switch to 'show me rows after the last one I saw'." | "Replace `OFFSET <large>` with keyset/cursor pagination (`WHERE id < :last ORDER BY id LIMIT n`) on an indexed column; ensure every page path has a finite page size." |
| No caching (hot path) | "This redoes the same expensive work every visit. Save (cache) the result so repeat visits are fast." | "Wrap this in-handler path in a cache (Redis / `unstable_cache` / `Rails.cache.fetch` / effective `Cache-Control: max-age>0`); set a sane TTL. Check whether a CDN/edge cache already fronts it." |

Every emitted finding follows the **deterministic rule — positive signature matches AND no negative
signal present** (no numeric score) — and carries its per-finding `confidence`. The report states
plainly that impact at scale is a static judgment: confirming an N+1 or a missing index's real cost
needs a runtime profiler (Bullet/Prosopite/Digma) or the live DB (Splinter/pglinter/
active_record_doctor), which a pre-launch scan deliberately doesn't run. When in doubt, **stay silent**
— a quiet, trusted perf section beats a noisy one.
