# Vertical: Tests & verification (`tests`)

Module: `references/tests.md`. Fills the 5-section `_TEMPLATE.md` contract for the tests
vertical. Scope: presence of *any* real tests, CI wiring, and critical-path coverage. Applies
broadly; **advisory below Scale tier** (a missing suite is a minor/advisory finding, never a
blocking FAIL until Scale).

Research verdict: **adapt / partial**. We borrow two OSS heuristics — the **OpenSSF Scorecard
CI-Tests** approach for CI detection and the **Repolinter presence-glob** approach for
test-infra detection — but we *adapt* both, we do not reuse them verbatim (see §2 for the exact
adaptations; the reviews were right that the original "verbatim" framing was wrong). We do NOT
execute the suite (unlike Meghshyams/production-readiness) — a static read keeps us fast and
dependency-free; we report test **presence / wiring / coverage-intent**, never a measured
coverage number and never a pass/fail run result.

Honesty rule binding for this vertical: tests are about **risk reduction, not correctness**.
Nothing here is statically provable as *fatal* — "no tests" never proves the app is broken, and
even with tests we cannot prove the *right* things are covered, that the suite *runs green*, or
that it isn't entirely skipped, without running it. Therefore **every finding in this module is
capped at `serious`** (Scale tier only); below Scale all findings are `minor`/advisory. Test
absence is the textbook heuristic-with-false-positives case (Scorecard itself says low score
!= at risk), so we WARN with a caveat, we never block launch.

The output target is `scan-report.json` verticals entry `{ "key": "tests", ... }`. Evidence
string is the pinned schema verbatim: `"<path>:<line> — <one-line description>"` + a
`confidence: confirmed | needs-check` flag.

---

## 1. Applies when

**Applies when:** the repo contains application source code with real logic (any package
manifest, or `src/`, or source files in a known language that contain application logic — see
the logic test below). Essentially always, for any project with code.

**N/A path (tightened — both reviewers).** N/A requires **ALL** of:
1. no package manifest (`package.json` / `pyproject.toml` / `Cargo.toml` / `go.mod` / `pom.xml`
   / `*.csproj` / `composer.json` / `Gemfile` / `mix.exs`), AND
2. no build script / build step of any kind, AND
3. no JS/TS file containing application logic — defined concretely as **any** of: `fetch(` /
   `XMLHttpRequest` / `addEventListener` / DOM mutation (`document.`, `.innerHTML`,
   `.appendChild`) / a route or handler definition — **beyond trivial inline handlers**
   (`onclick="…"` one-liners in HTML don't count as logic).

If any of the three fails, the vertical **applies** (default to `applies, needs-check` when in
doubt — the global rule biases toward auditing).

**N/A wording:** `N/A — "Static site with no application logic, manifest, or build step; automated tests not applicable."`

**Borderline example that is NOT N/A:** a single `app.js` (no manifest, no build) that does
`fetch('/api/cart')` and mutates `document.getElementById(...)` — this is interactive logic, so
the vertical APPLIES (findings will be `minor`/advisory below Scale).

Detection follows the global precedence rule (imported AND used) only for the "is there real
logic to test" judgment; the presence of test *files* is checked directly in §2.

## 2. What to look for

Detect in two independent layers, mirroring the research split: **(A) are there real tests at
all** (presence floor), **(B) is the suite wired to CI and gating**, and **(C) are the RIGHT
things tested** (critical-path coverage). Keep them separate — A is the floor, C is the real
signal.

**Scope rule (monorepo / non-root — both reviewers, `serious` gaps fixed).** ALL detection
below is **recursive** and **per-deployable-workspace**, not repo-root-only:
- Discover manifests recursively: `**/package.json`, `**/pyproject.toml`, `**/Cargo.toml`,
  `**/go.mod`, `**/pom.xml`, `**/build.gradle*`, `**/*.csproj`, `**/composer.json`, `**/Gemfile`,
  `**/mix.exs` — **excluding** `node_modules/`, `vendor/`, `.venv/`, `venv/`, `dist/`, `build/`,
  `.next/`, `target/`, `__pycache__/`, `.git/`.
- Each manifest defines a **workspace**. Test-presence is satisfied **per workspace**: a monorepo
  where `apps/web` has a suite but the *deployable* `apps/api` has none is a gap **on `apps/api`**,
  not a pass for the whole repo. Evaluate each deployable workspace independently and report the
  worst.
- The same exclusion list applies to every glob/grep below, so dependency-bundled or vendored
  test files never create false positives.

### A. Test infrastructure presence — `provable` (adapted Repolinter presence globs)

Adapted (not verbatim) from **Repolinter (todogroup/repolinter)** presence globs. Static
file/path detection BEFORE any reasoning, so we never hallucinate "no tests" when they live in a
nonstandard dir. **Presence of a runner/dir/dep is NOT sufficient on its own** — both reviewers
flagged that runner-config-or-dependency-equals-tests produces false passes with zero real
tests. A workspace counts as **having tests** only when **(a)** a test file/dir matches below AND
**(b)** at least one **real test declaration** is found inside it (not only fixtures, helpers,
snapshots, or empty files). If a dir/dep exists but no real declaration is found → `needs-check`
("test infra present, no executable test case found"), never a confirmed pass.

- **Test directories** — file-presence glob (recursive): `**/test/ **/tests/ **/__tests__/
  **/spec/ **/e2e/ **/cypress/` (excluding the vendor/build list above). — `provable`
- **Test filenames — extend per detected language** (this list is a **starting catalog**, not a
  fixed set; the original narrow glob produced the worst error — a false "no tests" on whole
  ecosystems). Detect the workspace language(s) from manifests/extensions first, then apply that
  language's full convention set:
  - **JS/TS:** `*.{test,spec}.{ts,js,tsx,jsx,mts,cts,mjs,cjs}` (covers the missing
    `.spec.tsx`/`.test.jsx`/`.spec.jsx`/mjs/cjs variants)
  - **Python:** `test_*.py`, `*_test.py`, `conftest.py`
  - **Go:** `*_test.go`
  - **Java/Kotlin:** `*Test.java`, `*Tests.java`, `*IT.java`, `*Test.kt`, `*Tests.kt`, `*Spec.kt`
  - **C#/.NET:** `*Test.cs`, `*Tests.cs`, `*Spec.cs`
  - **PHP:** `*Test.php` (PHPUnit)
  - **Ruby:** `*_spec.rb` (RSpec) **and** `*_test.rb` (minitest)
  - **Elixir:** `*_test.exs`
  - **Swift:** `*Tests.swift`, `*Test.swift`
  - **Rust:** **NO filename convention** — drop filename matching; instead grep source for
    `#[cfg(test)]` / `#[test]` and check for a top-level `tests/` integration dir.
  — `provable`
- **Unrecognized-convention fallback (both reviewers — prevents false "no tests").** If a
  `test`/`tests`/`spec` dir exists (or any of the above filename matches) but no file matches the
  *known* patterns for the detected language, emit `needs-check` **"tests present but
  unrecognized convention"** — **never** a confirmed "no tests at all". A confirmed "no tests"
  requires: no test dir, no filename match, AND no inline test declaration.
- **Real-test-declaration check** — grep matched test files for a framework declaration so empty
  files / fixtures / helpers / snapshots don't count: `it(`/`test(`/`describe(` (JS), `def test_`
  / `class .*Test` / `@pytest.mark` (Py), `func Test` (Go), `@Test` (JUnit), `#[test]` (Rust),
  `RSpec.describe` / `def test_` (Ruby), `class .*Test extends` (PHPUnit), `test ` macro (Elixir),
  `func test` in an `XCTestCase` (Swift). Zero declarations in all matched files → `needs-check`,
  not a confirmed pass. — `provable`
- **Test-runner config keys** — grep the workspace manifest / `Makefile` / `justfile` / `tox.ini`
  / `noxfile.py`: a `"test"` script in `package.json`; `jest`/`vitest`/`mocha`/`playwright`/
  `cypress` deps; `[tool.pytest]`/`pytest`/`tox`/`nox` in `pyproject.toml`; `go test` / `cargo
  test` / `mvn test` / `gradle test` / `dotnet test` / `phpunit` / `rspec` / `mix test` / `bazel
  test` invocations. This answers "a runner is **configured**"; it is **not** proof tests exist
  (see the real-declaration check above). — `provable`
- **Empty-shell / no-op guard (generalized — both reviewers).** A `"test"` script is classified
  **no-op (counts as no tests, not tests-present)** if it: (a) is empty/missing, (b) contains only
  `echo` / `true` / `:` / `exit 0` / `exit 1`, (c) matches the framework default no-op
  case-insensitively (`echo "Error: no test specified" && exit 1`), (d) ends in `|| true` /
  `|| exit 0` / passes `--passWithNoTests` (jest/vitest) with no test files present, or
  (e) **invokes only a linter/type-checker** (`eslint` / `tsc --noEmit` / `ruff` / `flake8`) with
  no test runner — documented sub-case: **"lint-only test script."** — `provable`

### B. CI wiring — test command statically wired (renamed — both reviewers)

Adapted from **OpenSSF Scorecard (ossf/scorecard) CI-Tests**. The reviewers were right that
"**CI actually runs tests**" is **not statically provable** — only that a test **command is
wired** is. Renamed accordingly. Two separate questions:

- **Does CI exist** — file-presence (recursive globs): `.github/workflows/**/*.{yml,yaml}`,
  `.circleci/config.yml`, `.travis.yml`, `Jenkinsfile`, `.buildkite/**`, `azure-pipelines.yml`,
  `.gitlab-ci.yml`. The Scorecard **provider keyword set**
  `{ github-actions, travis-ci, circleci, jenkins, buildkite, appveyor, woodpecker, mergeable }`
  is used **only** to answer this "does a CI provider exist" question — NOT as evidence tests run.
  **"No in-repo CI config" is `confirmed`; actual CI absence is `needs-check`** (CI may be wired
  externally — a branch-protection check, an external service). — `provable` (in-repo) /
  `needs-check` (external).
- **Test command statically wired** — the **sole authority** for "tests are wired to CI" is a
  job **step that invokes the detected runner** (`pytest` / `npm test` / `npm run test` / `vitest`
  / `go test` / `cargo test` / `jest` / `phpunit` / `dotnet test` / `mix test` / `rspec` / `mvn
  test` / `gradle test` / `tox` / `nox` / `bazel test` / `pnpm test` / `yarn test` / `bun test` /
  `deno test` / `nx test`). Resolve indirection: `run: make test` / `run: just test` → read the
  Makefile/justfile target; `npm test` → read the `package.json` script. A bare keyword match
  (job named "test", a comment, an install command, a cache key) is **not** wiring. — `provable`
- **Whether the wired tests actually run / pass / aren't skipped** — `needs-check` ALWAYS. A
  statically-wired step does not prove the suite is collectable, runs green, or isn't entirely
  skipped. Report wiring as `confirmed`, execution/pass-state as `needs-check`
  ("test step wired; cannot confirm it runs green without executing").
- **Indirection we cannot resolve** — reusable workflows / composite actions
  (`uses: ./.github/workflows/...`, `uses: org/repo/.github/workflows/...`), GitLab `include:`,
  remote pipeline templates: resolve **local** references; mark **remote/inaccessible** ones
  `needs-check` ("test step may live in an unresolved reusable workflow"), never a confirmed
  "CI does not test."
- **Non-gating / disabled CI test job** — grep the test job for `continue-on-error: true` /
  `allow_failure: true` / a trailing `|| true`, and check trigger scope: a test job that is
  manual-only (`workflow_dispatch` only), scheduled-only (`schedule` only), or branch/path
  filtered so it does **not** run on pull-request / push to the protected branch, **gates
  nothing**. Also check the deploy job does not bypass it (deploy not `needs:` the test job).
  Wiring without failure-propagation = false protection. — `provable`
- **Build / lint gate (split — both reviewers).** Treat **build** and **lint** as **separate**
  findings, each **gated by ecosystem applicability** (a missing build gate is N/A for a stack
  with no build/compile step). Build: a `build` / `tsc` / `compile` / `go build` / `cargo build`
  step. Lint: an `eslint` / `ruff` / `flake8` / `golangci-lint` step. Part of the minimum
  pre-launch bar (see §5). — `provable`

### C. Critical-path coverage — `needs-check` ALWAYS (the real signal; cannot be proven statically)

Whether the **right** flows are tested cannot be confirmed from a static read — it needs the
suite run and the app's intent. Capped at `serious`, and the reviewers were right it must be
**phrased as "could not confirm X is tested"**, never "likely untested," and must require a
corroborating signal before it fires (so a zero-test repo doesn't double-count this on top of
the §2.A "no tests" finding).

**Deterministic critical-flow identification (run-to-run stability — both reviewers).** To honor
the tiers.md guarantee (same repo + same tier → same verdict), critical flows are identified by a
**fixed, ordered priority list**, not by judgment, and a deterministic tie-break:
1. **auth** — `login` / `signin` / `signup` / `register` / `logout` / `session` / `password`
2. **payment** — `checkout` / `payment` / `billing` / `subscribe` / `webhook` (Stripe/payment)
3. the **single highest-fan-in core route/handler** (most internal references); tie-break =
   first in lexical path order.
Take at most the top 3–5 by this order. Same input → same set, every run.

**"Co-reference" is defined concretely and broadly (both reviewers).** A test file is considered
to **touch** a critical flow if it matches **ANY** of:
- the **route path string** (e.g. `"/checkout"`, `request(app).post('/checkout')`),
- the **handler/file basename** (import of, or string match on, the handler module),
- the **component/function name**,
- a **sibling test file in the same dir** as the handler.
This deliberately covers black-box HTTP/UI tests (`request(app).post(...)`, page objects) that
never import the handler symbol — the literal symbol-only grep was the false-positive generator.

- **Critical-path coverage gap** — a critical flow (from the ordered list) matches **none** of
  the co-reference signals. **Fires only when there is a corroborating signal** — i.e. the repo
  HAS tests elsewhere (so this is a *gap*, not a restatement of "no tests"). Phrasing:
  **"could not confirm a test exercises `<flow>`"**, not "likely untested." — `needs-check` always.
- **Happy-path-only / no error-path tests** — `needs-check`, **minor at every tier**, and a
  **weak heuristic** (acknowledged in-module). **Gated** behind "a critical path is already
  confirmed covered" — never fires on a repo with no tests or no identifiable critical path.
  Marker set broadened (both directions were brittle): `throws` / `.rejects` / `expect(...)
  .toThrow` / `assertRaises` / `pytest.raises` / `self.assertRaises` / `expect_err` /
  `Result::Err` / `should raise` / `wantErr` (Go table-driven) / status `400|401|403|409|422|429`
  and `5xx`. **Proximity is structural, not whole-file**: the marker must be in the **same
  `it`/`describe`/`test`/function block** as the critical-flow reference, so `expect(res.body
  .error).toBeNull()` in a success test does not count as a negative test. AI-generated code is
  the dominant happy-path-only case (regression: fixing onboarding silently breaks password
  reset) — this is the plain-language "why it matters" for a non-engineer, but we flag it as the
  weak signal it is.

### D. Tests present but disabled / non-gating — `provable` (new finding — both reviewers)

The module's whole thesis is "tests that don't gate = false confidence." The most common form in
vibe apps is tests that **exist and are wired but are skipped/disabled** — they pass every
presence check while gating nothing. Detect statically:
- **Skipped/disabled tests** — grep test files for `.skip` / `xit` / `xdescribe` / `describe.skip`
  / `test.skip` / `it.skip` / `@pytest.mark.skip` / `@unittest.skip` / `t.Skip()` / `#[ignore]` /
  `@Disabled` / `@Ignore`. Report **count vs total** (a suite 90% skipped gates almost nothing).
- **Focus-only exclusion** — `.only` / `fit` / `fdescribe` / `it.only` / `describe.only` silently
  **excludes the rest of the suite**; runner include/exclude config (`testPathIgnorePatterns`,
  pytest `-k`/`--ignore`) likewise.
- **Non-gating CI** — folded into §2.B (`continue-on-error` / `allow_failure` / `|| true` on the
  test job).
Severity: **minor below Scale, serious at Scale**. Cheap and provable statically.

## 3. Per-tier severity table

Rows = finding type. Cells = `fatal | serious | minor | N-A`. Note: **no cell is ever `fatal`** —
tests are risk-reduction, not statically-provable correctness (honesty rule). Below Scale the
whole vertical is advisory; per the tiers definition ("everything else advisory" / "nice to
have"), Hobby findings are **minor-advisory**, not N-A (both reviewers: N-A contradicts the
advisory rule; we surface them as minor advisory notes rather than silently dropping them).

| Finding | Hobby / Demo | Launch-ready | Scale / Commercial |
| --- | --- | --- | --- |
| No real tests at all (no test files / no executable test case) | minor | minor | serious |
| No CI config present (in-repo) | minor | minor | **serious** |
| Test command NOT wired into CI (CI exists, no runner step) | minor | minor | serious |
| CI test job present but non-gating (`continue-on-error` / not on PR/push / deploy bypasses it) | minor | minor | serious |
| No build gate in CI (where a build step applies) | minor | minor | minor |
| No lint gate in CI (where lint applies) | minor | minor | minor |
| Tests present but disabled / skipped / focus-only (§2.D) | minor | minor | serious |
| Critical path could not be confirmed covered — **auth / payment / webhook** (`needs-check`) | minor | minor | **serious** |
| Critical path could not be confirmed covered — other core route (`needs-check`) | minor | minor | serious |
| Critical path covered but happy-path-only / no error tests (`needs-check`, weak heuristic) | minor | minor | minor |
| `"test"` script is the default no-op / lint-only shell | minor | minor | serious |

Notes:
- **Hobby/Demo = `minor` advisory across the board** (changed from N-A per both reviewers). The
  tier treats tests as "nice to have," which the spec defines as *advisory = minor*, not
  *skipped*. We surface a one-line advisory note, never a blocker. (If a future tier genuinely
  wants tests *skipped entirely*, that must be stated as "skipped," not encoded as N-A on an
  applicable finding.)
- **Launch-ready = `minor` (advisory) for everything.** Surface it, recommend the minimum bar
  (§5), but it never blocks the verdict. Spec says tests are advisory below Scale.
- **Scale = `serious` for real gaps**, never `fatal` (honesty cap). **No-CI-at-all is `serious`
  at Scale** (changed from minor — both reviewers): no CI means nothing gates a regression, which
  is strictly worse than CI-without-a-test-step, and reconciles the §5 "build+lint+smoke is the
  minimum bar" claim with the table. **High-impact critical-flow gaps (auth / payment / webhook)
  are `serious` at Scale** (changed from minor — both reviewers: the design itself calls these
  highest-stakes).
- **`needs-check` items never *by themselves* change the verdict tier** (determinism guarantee):
  only **confirmed** findings gate the verdict band; a `needs-check` critical-path item is
  reported and counted for the report, but the deterministic verdict function keys off confirmed
  findings, so two runs that legitimately differ on a `needs-check` route do not flip
  Not-yet ⇄ Almost-there. (This preserves the tiers.md "same verdict on re-run" guarantee even
  though §2.C identification is now mechanical.)

## 4. Calibrated examples (2–3)

**Example 1 — no tests, Launch-ready (advisory floor).**
```jsonc
// package.json — only script present
"scripts": { "dev": "next dev", "build": "next build", "start": "next start" }
// no test/ dir, no *.test.* file (any ext), no jest/vitest dep, no .github/workflows
```
→ **minor (advisory)** at Launch-ready · No automated tests or CI detected. Heuristic WARN, not a
blocker — absence of tests doesn't prove the app is broken; below Scale it can't fail the launch.
At **Scale** the same finding is **serious**.

**Example 2 — default no-op / lint-only test script (false "tests present").**
```jsonc
"scripts": { "test": "echo \"Error: no test specified\" && exit 1" }
// or the subtler lint-only case:
"scripts": { "test": "eslint ." }
```
→ counts as **no tests** (empty-shell guard, incl. the lint-only sub-case), classified as the
"no real tests" row · The script exists but runs no test runner, so the presence heuristic must
not score it as covered. `minor` below Scale, `serious` at Scale.

**Example 3 — CI exists, test step wired but non-gating (Scale).**
```yaml
# .github/workflows/ci.yml
jobs:
  test:
    continue-on-error: true        # ← failures don't fail the build
    steps: [ { run: npm test } ]
  deploy:
    steps: [ { run: npm run deploy } ]   # ← does NOT `needs: test`
```
→ **serious** at Scale · A test step is statically wired (so naive presence checks pass), but
`continue-on-error: true` plus a deploy job that doesn't depend on it means a red suite still
ships green. "Wired but non-gating" is the false-confidence case the module exists to catch.
Execution/pass-state itself stays `needs-check` (we don't run it).

## 5. Evidence + fix

**Evidence** uses the pinned schema verbatim: `"<path>:<line> — <one-line description>"`, plus
`confidence: confirmed | needs-check`. Negative/absence findings need a real location, so use the
**repo-root sentinel** `repo:0` (or the nearest concrete enclosing manifest line) rather than an
unanchored "repo root" string:
- `apps/api/package.json:6 — no "test" script; no test runner configured in this workspace` · `confirmed`
- `repo:0 — no test/ tests/ __tests__/ spec/ dir and no *.test.* / *_test.* files in any workspace` · `confirmed`
- `.github/workflows/ci.yml:11 — test job has continue-on-error: true; failures do not gate` · `confirmed`
- `.github/workflows/ci.yml:0 — no test runner step found in any in-repo workflow (CI may run externally)` · `needs-check`
- `src/auth/login.ts:1 — could not confirm a test exercises the login flow (tests exist elsewhere)` · `needs-check`
- `src/routes/checkout.test.ts:14 — checkout test asserts 200 only; no negative/error-path case (weak heuristic)` · `needs-check`

**Fix** — the concrete target is the **minimum viable pre-launch test bar** (from the smoke-test
guides), not high coverage: a build step that confirms it compiles, a lint step, and one smoke
test that boots the app and asserts the most critical route returns 200, wired so the deploy
**depends on** it. Phrase at `comm_level`:

- **Non-technical:** "Right now nothing checks your app before you publish — if a later change
  breaks sign-in, you won't find out until a user does. Add one quick test that opens your app
  and confirms the main page loads, plus a step that checks it still builds, and make publishing
  wait for that check to pass. Ask your AI tool to 'add a smoke test that loads the homepage and a
  GitHub Actions workflow that runs it on every change and blocks deploy if it fails.'"
- **Writes some code:** "No tests/CI detected (or the test step doesn't gate). Add one smoke test
  that boots the app and asserts your most critical route returns 200, wire `npm test` (or
  `pytest`) into a GitHub Actions job, make the deploy job `needs:` it, and add `build` + `lint`
  steps. That covers regressions cheaply before you chase coverage."
- **Senior:** "No `test` script / runner config (`apps/api/package.json:6`); CI has no runner
  step / the test job is `continue-on-error` (`ci.yml:11`). Add a smoke test on the
  highest-stakes route, make `deploy needs: test`, gate on `test`+`build`+`lint`, un-skip any
  `.skip`/`.only` suites, and add negative-path tests on auth/checkout — error branches are the
  likely happy-path-only gap."

Every fix line states the heuristic caveat where relevant ("this is a presence/wiring heuristic;
it can't measure real coverage or prove the suite runs green") so the user knows it's WARN, not
proof.

---

## Review fold

Two independent reviews (CLAUDE: revise; CODEX: revise) were run on the prior draft. Resolution
of every point:

### Accepted (folded into the doc)

- **Glob misses ecosystems** (both, `serious`/`high`). Accepted. §2.A is now a **starting catalog,
  extended per detected language**: added `.spec.tsx`/`.test.jsx`/`.spec.jsx`/mjs/cjs, PHP
  (`*Test.php`), C#/.NET (`*Tests.cs`), Elixir (`*_test.exs`), Kotlin (`*Test.kt`/`*Spec.kt`),
  Java plural/IT (`*Tests.java`/`*IT.java`), Ruby minitest (`*_test.rb`), Swift; Rust drops
  filename matching and greps `#[cfg(test)]`/`#[test]` + `tests/` dir. Added a **needs-check
  "unrecognized convention" fallback** so a test dir with no known match is never a confirmed "no
  tests."
- **Root-only detection misses monorepos/subdirs** (both, `serious`/`high`). Accepted. Added the
  **Scope rule**: recursive manifest/config discovery (`**/…`) with a vendor/build **exclusion
  list**, per-deployable-workspace evaluation, worst-workspace reporting.
- **Runner config / dependency ≠ tests exist** (both, `serious`/`high`). Accepted. §2.A now
  requires a **real test declaration** inside a matched file (not just a dir/dep/runner); absent
  → `needs-check`, never a confirmed pass. Exclude fixtures/helpers/snapshots/empty/vendored.
- **"CI actually runs tests" is not statically provable** (both, `minor`/`high`). Accepted.
  Renamed §2.B to **"test command statically wired."** Runner-invocation grep is the **sole
  authority**; provider keyword set only answers "does CI exist." Dropped the "verbatim" claim.
  Execution/pass-state is `needs-check` always.
- **Runner allowlist too narrow** (CODEX, `high`). Accepted. Added tox, nox, Maven, Gradle,
  .NET, RSpec, PHPUnit, Mix, Bazel, pnpm/yarn/bun/deno, nx, and Makefile/justfile/script
  indirection resolution.
- **Reusable/composite workflows + Makefile indirection** (both, `minor`/`high`). Accepted.
  Resolve local `uses:`/`include:`/`run: make test`; mark remote/inaccessible ones `needs-check`,
  never confirmed "no tests."
- **Empty-shell guard too literal** (CLAUDE `minor`, CODEX `high`). Accepted. Generalized to
  empty/`true`/`:`/echo-only/default-regex/`|| true`/`--passWithNoTests`/**lint-only** sub-case.
- **Skipped/disabled/non-gating tests undetected** (both, `minor`/`high`). Accepted. New **§2.D**
  finding (`.skip`/`xit`/`.only`/`@Disabled`/`#[ignore]`, count-vs-total) + `continue-on-error`/
  `allow_failure`/non-PR-trigger/deploy-bypass in §2.B. Severity minor below Scale, serious Scale.
- **Negative-path markers brittle both ways** (both, `serious`/`high`). Accepted. Broadened the
  marker set (`pytest.raises`, `assertRaises`, `wantErr`, `Result::Err`, `expect_err`, 403/409/
  422/429/5xx) and made proximity **structural** (same `it`/`describe`/function block). Kept it
  **minor at every tier** and gated behind "critical path already confirmed covered."
- **§2.C co-reference vague** (both, `serious`/`high`). Accepted. Defined co-reference concretely
  and broadly (route-path string / handler basename / component name / sibling test file). Made
  it **always `needs-check`**, **re-phrased to "could not confirm…"** (not "likely untested"), and
  required a **corroborating signal** (tests exist elsewhere) so it never double-counts with the
  "no tests" finding.
- **§2.C non-deterministic → can flip verdict** (CLAUDE `minor`, CODEX `high`). Accepted both
  fixes: made critical-flow ID **mechanical and ordered** (auth → payment → highest-fan-in,
  lexical tie-break) AND stated that **needs-check items never by themselves change the verdict
  band** (only confirmed findings gate), double-protecting the tiers.md re-run guarantee.
- **No-CI < CI-without-tests at Scale is inconsistent** (both, `minor`/`high`). Accepted. Raised
  **"No CI config" to `serious` at Scale**; reconciled with the §5 "minimum bar" claim.
- **High-impact critical-flow gaps only minor at Scale** (CODEX `high`; CLAUDE flagged the
  determinism side). Accepted. Split the row: **auth/payment/webhook gaps are `serious` at Scale**.
- **Hobby N-A contradicts advisory tier** (CODEX `medium`; CLAUDE flagged the related table
  oddity). Accepted. Hobby cells changed from **N-A → `minor` advisory** across the board
  (tiers define non-required areas as advisory = minor, not skipped).
- **N/A condition undefined ("no JS logic")** (CLAUDE `minor`; CODEX `medium`). Accepted.
  Tightened to require **all of** no-manifest + no-build + no-real-logic, with concrete logic
  signals (`fetch`/XHR/DOM-mutation/event-handler/route) and a borderline NOT-N/A example;
  default to `applies, needs-check` when in doubt.
- **Build vs lint conflated; not ecosystem-gated** (CODEX `medium`). Accepted. Split into two
  rows, each gated by applicability (no build gate is N/A for no-build stacks).
- **Negative evidence has no valid `<path>:<line>`** (CODEX `medium`). Accepted. Defined the
  **`repo:0`** / `<manifest>:0` sentinel for absence findings.
- **In-repo CI absence ≠ true CI absence** (CODEX `medium`). Accepted. "No in-repo CI config" is
  `confirmed`; actual CI absence (could be external) is `needs-check`.
- **Recursive/canonical globs unspecified** (CODEX `medium`). Accepted. Pinned
  `.github/workflows/**/*.{yml,yaml}` and `**/tests/**`-style recursive globs in §2.
- **Default-no-op is both a row and "no tests" (dedup undefined)** (CODEX `medium`). Accepted.
  Canonical rule: a no-op `test` script **is classified as the "no real tests" finding** (one
  finding, not two); the dedicated row in §3 is the severity calibration for that same case.
- **Cannot detect uncollectable/crashing/skipped suites but may imply verification** (CODEX
  `high`). Accepted. §2.B/§2.C/§5 now explicitly mark execution/pass-state `needs-check` and state
  the limitation; §2.D adds the static skip detector.
- **"CI runs tests" should split into exists vs wired** (CODEX `medium`). Accepted — the §2.B
  rename does exactly this (CI-exists = provider file present; test-wired = runner step present).

### Rejected / no-change (with reason)

- **CODEX: "derive flows from routing and call graphs; request intent when ambiguous"** — partly
  rejected. We are deliberately a **static, non-interactive, no-app-intent** scan (DESIGN.md);
  asking the user mid-scan or building a full call graph is out of scope for v1. We took the
  *deterministic ordered-priority* half (auth/payment/highest-fan-in) instead, which gives
  repeatable flow identification without app-intent understanding. The §2.C finding stays
  `needs-check` precisely because we accept we can't fully nail this statically.
- **CODEX: "use coverage data"** — rejected for v1. Coverage data requires running the suite; the
  module's explicit design choice is a static read (no execution). Noted as a future upgrade path
  (a heavy vertical can later be dispatched to run the suite, per DESIGN.md).
- **CODEX: "run collection/tests" to detect crashing suites** — rejected for the same reason
  (static-only v1). We instead emit the explicit `needs-check` limitation.
