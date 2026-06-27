# Vertical: Tests & verification (`key: tests`)

Presence of real tests, CI wiring, and critical-path coverage. **Advisory below Scale** (a
missing suite is `minor` until Scale). Honesty rule: tests = risk reduction, not provable
correctness — **no finding is ever `fatal`**; every finding caps at `serious` (Scale only). We
read statically; we never run the suite, so we report **presence / wiring / coverage-intent**,
never a coverage number or a green/red result.

Evidence schema (verbatim): `"<path>:<line> — <one-line description>"` + `confidence: confirmed |
needs-check`. For absence findings use the sentinel `repo:0` (or the nearest enclosing
manifest `:0`).

**Scope (recursive, per-workspace).** All detection is recursive and per **deployable
workspace**, not repo-root-only. Discover manifests with `**/package.json`, `**/pyproject.toml`,
`**/Cargo.toml`, `**/go.mod`, `**/pom.xml`, `**/build.gradle*`, `**/*.csproj`, `**/composer.json`,
`**/Gemfile`, `**/mix.exs`. **Exclude** `node_modules/ vendor/ .venv/ venv/ dist/ build/ .next/
target/ __pycache__/ .git/` from every glob/grep. Test-presence is satisfied **per workspace** —
a monorepo where `apps/web` has tests but deployable `apps/api` has none is a gap on `apps/api`.
Report the worst workspace.

---

## 1. Applies when

**Applies when** the repo has application source with real logic. Essentially always.

**N/A only when ALL of:** (1) no package manifest, AND (2) no build script/step, AND (3) no JS/TS
file with application logic — concretely **any** of `fetch(` / `XMLHttpRequest` /
`addEventListener` / DOM mutation (`document.`, `.innerHTML`, `.appendChild`) / a route or handler
def — **beyond trivial inline HTML handlers**. If any of the three fails, the vertical applies;
when in doubt default to `applies, needs-check`.

**N/A wording:** `N/A — "Static site with no application logic, manifest, or build step; automated tests not applicable."`

NOT-N/A example: a single `app.js` (no manifest/build) doing `fetch('/api/cart')` + DOM mutation
is interactive logic → applies (findings `minor` below Scale).

## 2. What to look for

Three layers: **(A)** real tests exist, **(B)** suite wired to CI and gating, **(C)** the right
flows covered. Plus **(D)** disabled/non-gating tests.

### A. Test presence — `provable`

A workspace **has tests** only when a test file/dir matches AND a **real test declaration** lives
inside it. A dir / dep / runner config alone is **not** proof (false pass with zero tests).

- **Test dirs** (recursive glob): `**/test/ **/tests/ **/__tests__/ **/spec/ **/e2e/
  **/cypress/`. — `provable`
- **Test filenames — extend per detected language** (starting catalog, not fixed). Detect
  language from manifests/extensions, then apply that set:
  - JS/TS: `*.{test,spec}.{ts,js,tsx,jsx,mts,cts,mjs,cjs}`
  - Python: `test_*.py` `*_test.py` `conftest.py`
  - Go: `*_test.go`
  - Java/Kotlin: `*Test.java` `*Tests.java` `*IT.java` `*Test.kt` `*Tests.kt` `*Spec.kt`
  - C#/.NET: `*Test.cs` `*Tests.cs` `*Spec.cs`
  - PHP: `*Test.php`
  - Ruby: `*_spec.rb` (RSpec) **and** `*_test.rb` (minitest)
  - Elixir: `*_test.exs` · Swift: `*Tests.swift` `*Test.swift`
  - Rust: **no filename convention** — grep `#[cfg(test)]` / `#[test]` + check top-level `tests/`.
  — `provable`
- **Unrecognized-convention fallback** — a `test`/`tests`/`spec` dir (or filename match) exists
  but nothing matches the detected language's known patterns → `needs-check` "tests present but
  unrecognized convention." **Never** a confirmed "no tests" here. Confirmed "no tests" requires:
  no test dir AND no filename match AND no inline test declaration.
- **Real-test-declaration check** — grep matched files so fixtures/helpers/snapshots/empty files
  don't count: `it(`/`test(`/`describe(` (JS), `def test_`/`class .*Test`/`@pytest.mark` (Py),
  `func Test` (Go), `@Test` (JUnit), `#[test]` (Rust), `RSpec.describe`/`def test_` (Ruby),
  `class .*Test extends` (PHPUnit), `test ` macro (Elixir), `func test` in `XCTestCase` (Swift).
  Zero declarations in all matched files → `needs-check`, not a confirmed pass. — `provable`
- **Runner config** — grep manifest / `Makefile` / `justfile` / `tox.ini` / `noxfile.py`: a
  `"test"` script; `jest`/`vitest`/`mocha`/`playwright`/`cypress` deps; `[tool.pytest]`/`pytest`/
  `tox`/`nox`; `go test`/`cargo test`/`mvn test`/`gradle test`/`dotnet test`/`phpunit`/`rspec`/
  `mix test`/`bazel test`. Answers "runner configured," NOT "tests exist." — `provable`
- **No-op / empty-shell guard** — a `"test"` script counts as **no tests** if it: (a) is
  empty/missing; (b) is only `echo`/`true`/`:`/`exit 0`/`exit 1`; (c) matches the default
  `echo "Error: no test specified" && exit 1` (case-insensitive); (d) ends `|| true` / `|| exit 0`
  or passes `--passWithNoTests` with no test files; or (e) **invokes only a linter/type-checker**
  (`eslint`/`tsc --noEmit`/`ruff`/`flake8`) — the **lint-only** sub-case. — `provable`

### B. CI wiring — "test command statically wired" — `provable` / `needs-check`

"CI actually runs tests" is NOT statically provable — only that a command is **wired** is.

- **Does CI exist** — recursive presence: `.github/workflows/**/*.{yml,yaml}`,
  `.circleci/config.yml`, `.travis.yml`, `Jenkinsfile`, `.buildkite/**`, `azure-pipelines.yml`,
  `.gitlab-ci.yml`. Provider keyword set
  `{ github-actions, travis-ci, circleci, jenkins, buildkite, appveyor, woodpecker, mergeable }`
  answers **only** "does a provider exist," NOT "tests run." **No in-repo CI = `confirmed`**;
  actual CI absence = `needs-check` (CI may be external).
- **Test command wired** — the **sole authority**: a job step invoking the runner — `pytest` /
  `npm test` / `npm run test` / `vitest` / `go test` / `cargo test` / `jest` / `phpunit` /
  `dotnet test` / `mix test` / `rspec` / `mvn test` / `gradle test` / `tox` / `nox` / `bazel test`
  / `pnpm test` / `yarn test` / `bun test` / `deno test` / `nx test`. Resolve indirection:
  `run: make test` → read the Makefile target; `npm test` → read the script. A bare keyword (job
  named "test", a comment, a cache key, an install) is **not** wiring. — `provable`
- **Runs / passes / not-skipped** — `needs-check` ALWAYS. Wiring ≠ collectable/green/un-skipped.
  Report wiring `confirmed`, execution `needs-check`.
- **Unresolvable indirection** — reusable/composite workflows (`uses: ./…`, `uses: org/repo/…`),
  GitLab `include:`, remote templates: resolve **local**; mark remote/inaccessible `needs-check`
  ("test step may live in an unresolved reusable workflow"), never confirmed "no tests."
- **Non-gating test job** — `continue-on-error: true` / `allow_failure: true` / trailing `|| true`
  on the test job; or it runs only on `workflow_dispatch`/`schedule` (not PR/push to protected
  branch); or the deploy job does NOT `needs:` it. Wiring without failure-propagation = false
  protection. — `provable`
- **Build gate / Lint gate (separate, ecosystem-gated)** — Build: `build`/`tsc`/`compile`/
  `go build`/`cargo build`. Lint: `eslint`/`ruff`/`flake8`/`golangci-lint`. A missing build gate
  is N/A for a stack with no build step. — `provable`

### C. Critical-path coverage — `needs-check` ALWAYS

Cannot be proven statically. Capped `serious`. Phrase as **"could not confirm a test exercises
X"** — never "likely untested."

**Deterministic flow identification** (so re-runs match), fixed ordered priority, top 3–5:
1. **auth** — `login`/`signin`/`signup`/`register`/`logout`/`session`/`password`
2. **payment** — `checkout`/`payment`/`billing`/`subscribe`/`webhook`
3. **highest-fan-in core route/handler** (most internal refs); tie-break = first in lexical path
   order.

**Co-reference = a test file matches ANY of**: the route-path string (`"/checkout"`,
`request(app).post('/checkout')`); the handler/file basename; the component/function name; a
sibling test file in the handler's dir. (Covers black-box HTTP/UI tests that never import the
symbol.)

- **Critical-path coverage gap** — a listed flow matches **none** of the co-reference signals.
  **Fires only when tests exist elsewhere** (so it's a gap, not a restatement of "no tests").
  — `needs-check` always.
- **Happy-path-only / no error tests** — `needs-check`, **minor at every tier**, weak heuristic.
  **Gated** behind "a critical path is already confirmed covered." Markers: `throws`/`.rejects`/
  `expect(...).toThrow`/`assertRaises`/`pytest.raises`/`self.assertRaises`/`expect_err`/
  `Result::Err`/`should raise`/`wantErr`/ status `400|401|403|409|422|429`/`5xx`. **Proximity is
  structural** — same `it`/`describe`/`test`/function block as the flow reference, so
  `expect(res.body.error).toBeNull()` in a success test does NOT count.

### D. Tests present but disabled / non-gating — `provable`

Existing+wired+skipped passes every presence check while gating nothing — the module's
false-confidence theme.
- **Skipped/disabled** — `.skip`/`xit`/`xdescribe`/`describe.skip`/`test.skip`/`it.skip`/
  `@pytest.mark.skip`/`@unittest.skip`/`t.Skip()`/`#[ignore]`/`@Disabled`/`@Ignore`. Report
  **count vs total**.
- **Focus-only** — `.only`/`fit`/`fdescribe`/`it.only`/`describe.only` silently excludes the rest.
- **Non-gating CI** — see §2.B.
Severity: **minor below Scale, serious at Scale.**

## 3. Per-tier severity table

No cell is ever `fatal` (honesty cap). Below Scale all findings are `minor` advisory.

| Finding | Hobby / Demo | Launch-ready | Scale / Commercial |
| --- | --- | --- | --- |
| No real tests at all (no test files / no executable case) | minor | minor | serious |
| No CI config present (in-repo) | minor | minor | serious |
| Test command NOT wired into CI (CI exists, no runner step) | minor | minor | serious |
| CI test job present but non-gating (`continue-on-error` / not on PR/push / deploy bypasses) | minor | minor | serious |
| No build gate in CI (where a build step applies) | minor | minor | minor |
| No lint gate in CI (where lint applies) | minor | minor | minor |
| Tests present but disabled / skipped / focus-only (§2.D) | minor | minor | serious |
| Critical path not confirmed covered — **auth / payment / webhook** (`needs-check`) | minor | minor | serious |
| Critical path not confirmed covered — other core route (`needs-check`) | minor | minor | serious |
| Critical path covered but happy-path-only / no error tests (`needs-check`, weak) | minor | minor | minor |
| `"test"` script is the default no-op / lint-only shell | minor | minor | serious |

Rules:
- **"Advisory" defined:** an advisory finding is **capped at `minor`**, so by the SKILL.md verdict
  function it can cost a *perfect* "Ready to launch" (→ Almost there) but can **never** floor the
  verdict at "Not yet" or "Do not launch". Advisory = severity-capped, NOT verdict-invisible. Below
  Scale, missing tests are `minor` — they cost a perfect "Ready to launch" (→ Almost there) but
  never floor the verdict at "Not yet"/"Do not launch". At Scale a real gap is `serious` (→ Not yet).
- **Hobby/Demo = `minor` advisory** across the board (tests are "nice to have"). Surface a one-line
  note; it never floors the verdict (worst case: keeps you at Almost there, not Ready).
- **Launch-ready = `minor` advisory** for everything; recommend the §5 bar. Same as above —
  capped at `minor`, so it can cost a perfect Ready but never floors at Not yet.
- **Scale = `serious`** for real gaps, never `fatal`. No-CI-at-all is `serious` (nothing gates a
  regression — worse than CI-without-a-test-step). Auth/payment/webhook gaps are `serious`.
- **Every emitted finding gates by its severity — `confirmed` and `needs-check` alike** (per the
  SKILL.md verdict function). A `needs-check` finding here is capped at `serious` (no cell is ever
  `fatal`), so at Scale it can floor the verdict at Not yet, and below Scale it stays `minor`
  advisory. The same-verdict-on-re-run guarantee holds **because the static scan is mechanical** —
  a flow's co-reference signals either match or they don't, so the same repo at the same tier
  yields the same `needs-check` set every run — **NOT** because `needs-check` is excluded from the
  verdict. (The only confirmed-vs-needs-check distinction is the fatal cap, which doesn't apply to
  this module since nothing here is ever `fatal`.)
- A no-op `"test"` script is the **same finding** as "no real tests" (one finding, not two); the
  dedicated row is its severity calibration.

## 4. Calibrated examples

**Example 1 — no tests, Launch-ready (advisory floor).**
```jsonc
// package.json — only these scripts; no test/ dir, no *.test.* (any ext), no jest/vitest, no .github/workflows
"scripts": { "dev": "next dev", "build": "next build", "start": "next start" }
```
→ **minor (advisory)** at Launch-ready · No tests/CI. Heuristic WARN — absence doesn't prove
breakage; below Scale it is `minor` (→ Almost there, never Not yet). At **Scale** → **serious** (→ Not yet).

**Example 2 — default no-op / lint-only test script (false "tests present").**
```jsonc
"scripts": { "test": "echo \"Error: no test specified\" && exit 1" }
// subtler: "test": "eslint ."   ← lint-only, also counts as no tests
```
→ **no tests** (empty-shell guard, incl. lint-only) · script runs no runner. `minor` below Scale,
`serious` at Scale.

**Example 3 — CI test step wired but non-gating (Scale).**
```yaml
# .github/workflows/ci.yml
jobs:
  test:
    continue-on-error: true            # failures don't fail the build
    steps: [ { run: npm test } ]
  deploy:
    steps: [ { run: npm run deploy } ] # does NOT `needs: test`
```
→ **serious** at Scale · A test step is statically wired (naive presence passes), but
`continue-on-error` + a deploy that doesn't depend on it means a red suite ships green.
Execution/pass-state stays `needs-check` (we don't run it).

## 5. Evidence + fix

Pinned schema; absence findings use `repo:0` / `<manifest>:0`:
- `apps/api/package.json:6 — no "test" script; no runner configured in this workspace` · `confirmed`
- `repo:0 — no test dir and no *.test.* / *_test.* files in any workspace` · `confirmed`
- `.github/workflows/ci.yml:11 — test job has continue-on-error: true; failures do not gate` · `confirmed`
- `.github/workflows/ci.yml:0 — no test runner step in any in-repo workflow (CI may run externally)` · `needs-check`
- `src/auth/login.ts:1 — could not confirm a test exercises the login flow (tests exist elsewhere)` · `needs-check`
- `src/routes/checkout.test.ts:14 — checkout test asserts 200 only; no negative/error case (weak heuristic)` · `needs-check`

**Fix** — target the **minimum viable pre-launch bar**, not high coverage: a build step, a lint
step, and one smoke test that boots the app and asserts the most critical route returns 200,
wired so deploy **depends on** it. Phrase at `comm_level`:

- **Non-technical:** "Nothing checks your app before you publish — if a later change breaks
  sign-in, you won't know until a user does. Add one quick test that opens your app and confirms
  the main page loads, plus a build check, and make publishing wait for it to pass. Ask your AI
  tool: 'add a smoke test that loads the homepage and a GitHub Actions workflow that runs it on
  every change and blocks deploy if it fails.'"
- **Writes some code:** "No tests/CI (or the test step doesn't gate). Add a smoke test that boots
  the app and asserts your most critical route returns 200, wire `npm test`/`pytest` into a
  GitHub Actions job, make deploy `needs:` it, add `build`+`lint`. Covers regressions cheaply
  before chasing coverage."
- **Senior:** "No `test` script / runner (`apps/api/package.json:6`); CI has no runner step or the
  test job is `continue-on-error` (`ci.yml:11`). Add a smoke test on the highest-stakes route,
  `deploy needs: test`, gate on `test`+`build`+`lint`, un-skip `.skip`/`.only` suites, add
  negative-path tests on auth/checkout."

Every fix states the caveat where relevant ("presence/wiring heuristic — can't measure real
coverage or prove the suite runs green") so the user reads it as WARN, not proof.
