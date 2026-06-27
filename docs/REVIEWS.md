# Review trail

How each part of the `production-scan` skill was reviewed. Review history lives **here**, not in the
runtime skill files (historical conclusions in a SKILL/module file can bias an LLM executor and go
stale). Two independent reviewers were used throughout: **Codex** (`codex exec`, gpt-5.5,
read-only sandbox) and **Claude** sub-agents.

## Per-vertical modules (8)

Each vertical ran the full pipeline before it was committed:

1. **Research** — web search for existing OSS prior art (gitleaks / trufflehog / detect-secrets,
   semgrep / bandit / eslint-security rule-sets, etc.) → an explicit `use | adapt | build` verdict.
   Outcome: **adapt/build** for all — existing tools cover detection patterns but none produce a
   tier-aware, LLM-driven static audit with `file:line` evidence and plain-language fixes. We borrow
   their detection rules (mirrored where noted, e.g. secrets follows gitleaks' provider-prefix +
   per-rule-entropy architecture) and add the tier/verdict/communication layer.
2. **Design doc** — `docs/verticals/<key>-DESIGN.md`, written against the 5-section contract.
3. **Dual review** — Codex and Claude each critiqued the design doc independently, in parallel.
4. **Fold** — both reviews folded into the design (recorded inline in each design doc's review
   section), then the module built against the reviewed design.

## Meta `SKILL.md` + whole-skill consistency

`SKILL.md` was built last (it depends on every vertical existing), then hardened over **10
adversarial Codex review rounds** plus a whole-skill Claude completeness critic. The reviews drove
real correctness fixes, not just wording. Round-by-round remaining-issue count:

| Round | Verdict | Issues | Highlights fixed |
| --- | --- | --- | --- |
| 1 | revise | 17 (w/ criticals) | verdict-function self-contradiction (needs-check "floors" vs "can't gate"); no cross-module ownership; CORS/RLS/error-tracking double-counts; no deterministic id/status/confidence |
| 2 | reject | 6 | residual double-counts (auth↔secrets RLS, error-handling↔deploy-config debug, input-data-safety↔auth mass-assignment); calibration gap |
| 3 | revise | 8 (all major) | payments→tier consistency; advisory wording; secrets confidence cells; F1 fatal-vs-serious |
| 4 | revise | 2 | auth examples/E1 still emitting findings owned by secrets |
| 5 | revise | 5 (mostly stale review-fold notes) | deleted in-module review-fold sections; tiers.md open-datastore severity |
| 6 | revise | 2 (serious) | auth F1 hardcoded-secret overlap; tenant mass-assignment emitter gap |
| 7 | revise | 1 | a stray "gates only at Scale" in SKILL.md Step 2 |
| 8 | revise | 2 (medium) | observability A3 N-A-at-Hobby; table-header framing |
| 9 | revise | 1 (serious) | observability tier-framing |
| 10 | **ship** | **0** | — |

### Key architectural decisions the reviews forced

- **Verdict function gates ALL emitted severities** (confirmed *and* needs-check); the only
  confirmed-vs-needs-check distinction is the **fatal cap** (only `confirmed` can be fatal;
  `needs-check` capped at `serious`). Determinism comes from the scan being mechanical, not from
  excluding needs-check findings.
- **Cross-module ownership matrix** (SKILL.md Step 4) — exactly one canonical owner emits each fact;
  others cross-reference. Final ownership: `auth` owns datastore authorization rules (RLS / Firestore
  / Storage / Realtime — it has the full parser); `secrets` owns credential material (incl. an
  exposed `service_role`/admin key); `deploy-config` owns CORS / debug-mode / source-maps / headers;
  `input-data-safety` owns sensitive-logging; `observability` owns error-tracking / health;
  `auth` F5 owns role/`is_admin`/`tenant` mass-assignment.
- **Closed findings schema** (`id / severity / confidence / evidence / rule / fix`) with deterministic
  `id` generation and mechanical vertical `status`, so re-scan diffing is stable.

## Reproducing a review

```bash
nvm use 18
codex exec --skip-git-repo-check -s read-only -C <repo-root> "<review prompt>"
```

Claude reviews were run as sub-agents over the same files.
