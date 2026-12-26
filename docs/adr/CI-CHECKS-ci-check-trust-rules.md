# ADR-CI-CHECKS-ci-check-trust-rules: CI Check Trust Rules

Date: 2026-12-05

## Status

Accepted

## Context

Several CI checks and reporters exist to stop a green or empty result from hiding a real problem. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### CRDT skew alarm (`.github/scripts/crdt-skew-*.mjs`)

- The upstream override must live in `pnpm-workspace.yaml`: pnpm 11 ignores the `pnpm` field of `package.json` and would test the pinned release while reporting green. The matching `allowBuilds` entry is required, or pnpm skips comfy-multi-player's `prepare` script and every import fails in a way that looks like skew.
- The verdict is conservative. `no-skew-signal` requires a complete run where every test passed, because Vitest also reports zero failures for cancelled, empty or skipped suites. A file that failed to collect counts as skew, since a removed upstream export produces exactly that. An intentional skip must be accounted for in `verdictFor`, not by relaxing the rule.

### Ecosystem matrix (`vitest.matrix.config.mts`, `scripts/registry-census/matrix_spec_template.ts`)

The matrix runs generated per-pack specs against the real runtime, never in `test:unit`. `include`, `exclude` and `setupFiles` are assigned after `mergeConfig`, which concatenates arrays and would otherwise inherit the base exclusion of this directory and the fake-timer setup. Unhandled rejections are tolerated only from frames inside the generated pack tree; tolerating all of them hid configuration, worker and OOM failures. The spec template is checked in so `tsc` catches a `runPack` signature change.

### Production asset check (`checkAssetsFlagArtifact.ts`)

Build provenance is checked first so a stale `dist/` reports "wrong commit". Test-fixture path markers are matched only against sourcemap `sources`, since production code may mention them in text. The forbidden mock sentinel is a value and is scanned across all chunk text. Sourcemaps are excluded from gate counting because they carry the gate's own source.

### Reporters

- `fallow-findings.ts` exists because GitHub shows at most ten annotations per type per step, and on PR 17436 pre-existing warnings hid both blocking errors. Fallow writes an `{error, message}` envelope instead of a report when it fails; that, an unreadable file, or a changed section shape is rendered as an errored run, never as "no findings", and the renderer never crashes the step.
- `size-report.ts` omits unchanged bundles to stay under GitHub's 65 k character comment limit.
- `perf-stats.ts` (`classifyChange`) requires a minimum absolute delta as well as a z-score, because integer count metrics with near-zero variance turn an 11→12 change into a large z.

### Shared helpers

- `github-rest.ts` replaces `actions/github-script` in tested `tsx` steps and so supplies auth and retries itself. It retries 5xx, 429 and 403 responses carrying rate-limit headers, as github-script's `retries` did, caps `retry-after` at 30 s, and raises other 4xx immediately.
- `actions-output.ts` (`setOutput`) falls back to stdout outside Actions and only carries single-line values.
- `check-binary-size.test.ts` isolates git from global and system config, since binary detection and rename detection depend on it, and uses a 30 s timeout because chains of git subprocesses stall under load.

## Consequences

- These checks report "inconclusive" or "errored" more often than a naive check would.
- The skew alarm needs updating when pnpm changes how overrides are read.
