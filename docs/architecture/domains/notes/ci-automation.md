# CI automation notes

Constraints that code in the `ci-automation` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Coverage delta baselines

- `coverage-slack-notify.ts` and `readE2eSnapshot` treat a merge with a lost shard, or with missing or unreadable metadata, as incomplete and never compare it with a whole one; this is the publication-side guard behind the package job's rejection of incomplete artifact sets (ADR-TESTING-E2E-coverage-measurement-and-test-selection).
- Baselines must prove completeness too: a legacy baseline without metadata is withheld for one run and then replaced by the new artifact. Only whole merges become baselines, so a baseline may be several merges back and the report names the span.
- `orderE2eCoverage` does not publish E2E coverage under a PR when the measuring run came from a commit this one does not contain, because E2E coverage is whichever run last finished on main. Runs finish out of order, so the baseline is withheld rather than moved backwards.
- `Compare(base, head)` returns GitHub's compare status, so `ahead` means `base` is an ancestor of `head`, and a failed comparison is `unknown`. `orderE2eCoverage` reports `unknown` as unavailable, not as an ancestry result. An identified baseline is never replaced by a measurement without a sha; a sha-less legacy baseline stays replaceable.
- `fetchGitHubJson` refuses to run without `GH_TOKEN` or `GITHUB_TOKEN`, because an unauthenticated read of a private repository answers 404, which the ancestor walk would read as a missing commit and step one further back.
- `resolveUnitBaseline` follows first parents to the nearest measured ancestor, because merge-queue batches run only the batch head, a parent's run may be in flight, and failed shards upload nothing.
- `resolveUnitBaseline` trusts only runs that reached a verdict, since a cancelled run's `always()` upload may hold a half-merged report. `liveArtifactNamesOf` skips expired artifacts, which the listing endpoint still returns.
- `History.unitRunsFor` lists `CI: Tests Unit` push runs for a sha newest first, and a run's `conclusion` is null while in flight; a walk that gives up reports the oldest commit it rejected in `lastChecked`, or null at a root commit.
- `coverage-slack-notify.yaml` also reports merges whose unit run failed, because the coverage floors are checked in the step that merges the shard reports; reporting only successful runs skipped exactly those regressions and let the next delta subtract them out.
- `ci-tests-unit.yaml` gives every push to `main` its own concurrency group keyed by sha, because a shared group let one merge cancel the run measuring the merge before it.
- `coverage-metadata.ts` doubles as a CLI so the notify workflow gates its E2E baseline on the reporter's own parser; it prints exactly `true` or `false`, and `false` for anything it cannot read as a whole merge.
- Unit shard artifacts are retained longer than one day so a later "re-run failed jobs" still finds them; one-day retention broke `test-report`.
- Some merges therefore produce no E2E or unit delta in Slack, and a reported delta may span several merges and says so.

## Custom-node manifest generation (`scripts/cloud-manifest.ts`)

- Pack ids in the YAML and snapshot dirnames match only up to case and separators, so they join through `joinKeyOf`.
- `CloudExtensionSentinels` holds one boot-registered extension per pack, read from the JS Cloud serves at `/extensions/`. One sentinel proves the pack loaded; asserting the full set would fail on conditionally registered extras.
- `CloudCannotRunAlone` is calibrated from gate-run failures and kept as a sidecar so regeneration preserves it.
- The default two node sentinels are alphabetical; a curated overlay may name the workflow's own nodes instead, but they must still be registered in that environment.
- A YAML pack with no snapshot nodes is recorded in the manifest for review rather than thrown on, so it does not block every other pack's row. When such packs outnumber the joined ones, the generator throws instead, because the dirname mapping rule has broken.

## Custom-node shards and quarantine (`customNodeShard.ts`, `customNodeQuarantine.ts`)

- `shardOf` balances by `expectedNodeCount` with greedy longest-processing-time, not by pack count; round-robin striping produced a 4.86x spread and the slowest shard sets the run time.
- Shards are assigned over the full manifest and excluded packs are dropped afterwards. Packs in a shard share one Python environment, so neighbours change which optional imports resolve and how many nodes a pack registers; packing the filtered list moved 26 of 81 packs when four left quarantine.
- The workflow's install loop and the specs both read the shard's slice from `loadManifest()`; the workflow never re-derives the stripe.
- Quarantine removes a pack from coverage, so every source failure is rechecked against the live world and a fixed entry fails the run (see the test-support notes).
- Hardware exclusions cannot be rechecked on the CPU runner; they stay listed in every Actions summary with the GPU work needed to restore them.

## Custom-node detection proof (`custom-node-proof.ts`)

- The detection proof switch (`__COMFY_CUSTOM_NODE_DETECTION_PROOF_TIER__`) is checked for leaks only under `src/`, so tests and scripts may contain the literal.

## CRDT skew alarm

- The upstream override for `.github/scripts/crdt-skew-*.mjs` lives in `pnpm-workspace.yaml`, because pnpm 11 ignores the `pnpm` field of `package.json` and would test the pinned release while reporting green.
- The matching `allowBuilds` entry is required, or pnpm skips comfy-multi-player's `prepare` script and every import fails in a way that looks like skew.
- `no-skew-signal` requires a complete run where every test passed, because Vitest also reports zero failures for cancelled, empty or skipped suites; a file that failed to collect counts as skew, since a removed upstream export produces exactly that.
- An intentional skip is accounted for in `verdictFor`, never by relaxing the verdict rule.

## Ecosystem matrix

- The matrix (`vitest.matrix.config.mts`) runs generated per-pack specs against the real runtime and never runs in `test:unit`.
- `include`, `exclude` and `setupFiles` are assigned after `mergeConfig`, which concatenates arrays and would otherwise inherit the base exclusion of the matrix directory and the fake-timer setup.
- Unhandled rejections are tolerated only from frames inside the generated pack tree; tolerating all of them hid configuration, worker and OOM failures.
- `scripts/registry-census/matrix_spec_template.ts` is checked in so `tsc` catches a `runPack` signature change.

## Production asset check

- `checkAssetsFlagArtifact.ts` checks build provenance first so a stale `dist/` reports "wrong commit".
- Test-fixture path markers are matched only against sourcemap `sources`, since production code may mention them in text; the forbidden mock sentinel is a value and is scanned across all chunk text.
- Sourcemaps are excluded from gate counting because they carry the gate's own source.

## Reporters

- `fallow-findings.ts` exists because GitHub shows at most ten annotations per type per step, and pre-existing warnings once hid both blocking errors.
- A Fallow `{error, message}` envelope, an unreadable file or a changed section shape renders as an errored run, never as "no findings", and the renderer never crashes the step.
- `size-report.ts` omits unchanged bundles to stay under GitHub's 65 k character comment limit.
- `perf-stats.ts` (`classifyChange`) requires a minimum absolute delta as well as a z-score, because integer count metrics with near-zero variance turn an 11→12 change into a large z.

## Shared helpers

- `github-rest.ts` replaces `actions/github-script` in tested `tsx` steps and supplies auth and retries itself: it retries 5xx, 429 and rate-limited 403, caps `retry-after` at 30 s, and raises other 4xx immediately.
- `actions-output.ts` (`setOutput`) falls back to stdout outside Actions and carries only single-line values.
- `check-binary-size.test.ts` isolates git from global and system config, because binary detection and rename detection depend on it.

## Release sheriff

- `scripts/release-sheriff/release-sheriff.ts` owns backports, version bumps and automation-authored PRs, because bot PRs sat unassigned for weeks; gh reports apps as `app/<slug>`.
- Version-bump branches must include the version number (`version-bump-fix-…` is a feature branch); backports match the `[backport` title prefix written by `pr-backport.yaml`, not a substring.
- Existing assignees and review requests are never overwritten; candidates come from narrow queries merged by number, then re-filtered by `isSheriffPr`.
- `assigneeAccepted` checks the echoed assignee list, because `POST …/assignees` silently ignores a login without push access and still returns 201.
- Assignment and review request are independent; one failing does not undo the other.
- Reads retry GraphQL 502/503; mutations retry once only, since their failures (422, 403) are usually permanent, and assignment retries are safe because adding an assignee is idempotent.
- Workflow outputs are forced to one line (`singleLine`) and `degraded` is written once, because a heredoc output ends at the first matching delimiter line; the failure step reads `degraded` so the Slack alert says why.

## Backport labels

- `tools/ci/src/cicd/backport-label.ts` derives the `backport` label from the branch name, because `pr-backport.yaml` labels only PRs it creates and hand-finished conflicted cherry-picks would otherwise be hidden from `backport-auto-merge.yaml`.
- The `backport` label marks generated backport PRs and is distinct from the `needs-backport` request label of ADR-RELEASES-one-label-requests-core-backports.
- `toSafeBranchName` copies the workflow's `tr '/' '-'` exactly, including its collisions, because matching the producer is the point; changes to `pr-backport.yaml` branch naming must be mirrored there.
- The branch pattern allows a `<user>/` prefix because hand-finished backports use one, while the `\d+-to-` core and base check keep branches merely about backports out.
- Workflows running under `PR_GH_TOKEN` use REST instead of `gh pr edit`, which needs `read:org` over GraphQL.
- Label cleanup reads, then decides, then deletes, and never pipes the read into `grep`, where a failed read looks like an absent label.

## Stranded fixes

- `check-stranded-release-commits.ts` exists because merged onto a release branch is not shipped: a fix backported after its patch was tagged reached users a week late.
- Only lines users consume are checked: the ComfyUI-pinned minor and the newest minor on PyPI; same-line lag of the pin is a defect, while stable trailing the newest minor is intended.
- The newest version is compared per line on PyPI, not against the pin.
- Fix subjects include bare `Fix …` leads with no colon; git is called with `execFileSync` because ref names may contain shell metacharacters.
- A branch version ahead of its newest tag is a pending bump needing recovery, not a new dispatch; dispatch fails closed when either value is unreadable, and `resolveTargetVersion` applies the same rule.
- The stranded pinned line is emitted so CI can cut the patch.
- `justPublishedTag` comes from `RELEASE_TAG`, the tag whose GitHub release triggered the run, and is null on the daily cron; when it equals the line's latest tag, PyPI publishing is still in flight, so the lag is not yet a failure and the daily run re-checks it.

## ComfyUI release target (`resolve-comfyui-release.ts`)

- `TARGET_BRANCH` (`core/<major>.<minor>`) overrides every other selection. Otherwise `RELEASE_TYPE=patch` targets the pinned minor (a hotfix of the production version), and `minor`, the default weekly cadence, targets the next minor branch and falls back to the pinned minor when that branch does not exist.

## SDK release plan (`scripts/sdk-release-plan.ts`)

- `ingest-types` is bumped by patch while the hand-written SDK packages stay on `1.0.0-alpha.N` prereleases, as ADR-RELEASES-PACKAGES-sdk-packages-release-through-version-bump-prs requires.

## Slack changelog

- `release-slack-changelog.ts` posts a short headline first and the changelog as sequential replies, because Slack orders a thread by arrival.
- Chunks are 3500 characters (a readability size, not a protocol limit), split on whole lines and never blank, since `chat.postMessage` rejects empty text.
- Posts are paced at about one per second per channel; a 429 has no JSON body, so status is checked before parsing, and a 200 with `ok: false` is a failure.
- The What's Changed section ends at `## `, not `###`, since GitHub emits category subheadings inside it; PRs are counted by distinct URL because New Contributors repeats them.
- Duplicate detection matches the release URL with a boundary (v1.56.1 is a prefix of v1.56.10), because un-publishing to roll back Latest re-fires `published`.
- If the history read lacks `channels:history`, the changelog posts anyway, because a silent release is worse than a duplicate.
- The release JSON is read from a file and never enters the environment, because release bodies approach Linux's 128 KB `MAX_ARG_STRLEN` and a larger one would fail every later step with "Argument list too long".
- The entry avoids top-level await so `tsx -e` imports still work.
