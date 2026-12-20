# ADR-TESTING-COVERAGE-coverage-baselines-and-publication: Coverage Baselines and Publication

Date: 2026-12-05

## Status

Accepted

## Context

Per-merge coverage deltas are posted to Slack and PRs. Without care they attribute movement to the wrong commit or compare incomplete runs. These records were moved out of code comments when the repository adopted a no-comments policy. They extend ADR-TESTING-E2E-coverage-measurement-and-test-selection.

## Decision

- **Completeness (`coverage-slack-notify.ts`, `readE2eSnapshot`).** A lost shard drops hits and files, so an incomplete merge is not comparable with a whole one. Missing or unreadable metadata counts as incomplete. Baselines must prove completeness too; legacy baselines without metadata are withheld for one run, after which the new artifact replaces them. Because only whole merges become baselines, a baseline may be several merges back, and the report names the span.
- **E2E ordering (`orderE2eCoverage`).** E2E coverage is whichever run last finished on main, so it may come from a commit this one does not contain; it is then not published under this PR. Runs finish out of order, so the baseline is also withheld rather than moved backwards. A failed ancestry comparison is reported as unavailable, not as an ancestry result. An identified baseline is never replaced by a measurement without a sha; a sha-less legacy baseline stays replaceable.
- **Unit baseline (`resolveUnitBaseline`).** The walk follows first parents to the nearest measured ancestor, because merge-queue batches run only the batch head, a parent's run may be in flight, and failed shards upload nothing. Only runs that reached a verdict are trusted, since a cancelled run's `always()` upload may hold a half-merged report. `liveArtifactNamesOf` skips expired artifacts, which the listing endpoint still returns.
- **Artifact retention.** Unit shard artifacts outlive one day so that "re-run failed jobs" later still finds them; one-day retention broke `test-report` on PRs 22645 and 22507.

## Consequences

- Some merges produce no E2E or unit delta in Slack.
- Reported deltas may span several merges and say so.
