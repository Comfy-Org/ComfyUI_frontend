# ADR-TESTING-UNIT-vitest-configuration-and-network-guard: Vitest Configuration and Network Guard

Date: 2026-12-05

## Status

Accepted

## Context

The Vitest section of `vite.config.mts` sets coverage floors and environment options whose reasons are not visible in the values. `vitest.setup.ts` blocks network access from unit tests, and `src/vitestSetup.test.ts` keeps that guard covered. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Vitest configuration choices

- **Critical coverage bucket.** `CRITICAL_COVERAGE_GLOB` is one brace glob so Vitest aggregates all critical directories into one thresholds bucket instead of one per glob.
- **Agent panel floor.** `AGENT_PANEL_COVERAGE_THRESHOLDS` sit about three points under the measured coverage of `src/workbench/extensions/agent` (re-measured 2026-10-22: 95.88 % statements, 91.70 % branches, 96.69 % functions, 97.51 % lines), roughly one large untested file of headroom. The config throws if the root directory moves, so the bucket cannot silently match zero files.
- **No network in happy-dom.** Subresource loading is disabled because a remote `<iframe src>` or stylesheet outlives the test, and happy-dom's teardown abort is reported against whichever file is running.
- **Timezone.** `TZ` is pinned to UTC, as in CI, so date assertions do not depend on the contributor's timezone.

### Unit test network guard

A real request from a unit test outlives the test that started it. When it
fails later, the error is logged after the environment is torn down and the
run fails on an unhandled rejection that no test explains. Absolute http(s)
`fetch` calls are therefore rejected; other schemes such as `data:` reach the
real fetch.

happy-dom loads subresources such as `<script src>` through its own pipeline,
which bypasses the fetch guard. Subresource loading is disabled so such an
element errors synchronously; any asynchronous behaviour there means scripts
are reaching the network again.

## Consequences

- The agent floor must be re-measured when the panel changes substantially.
- Code that depends on fetching subresources cannot be unit-tested as is.
- The guard tests must stay. A new happy-dom loading path must be checked against this guard.
