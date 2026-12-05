# ADR-TESTING-CUSTOMNODES-0105: Custom Node Compatibility Suite and Clean-Room Fixtures

Date: 2026-12-05

## Status

Accepted

## Context

`browser_tests/fixtures/customNode/`, `fixtures/utils/customNodeSuite.ts` and
`browser_tests/tests/customNodes` run pinned core and third-party node packs
from a manifest, sharded across CI runners, against a real ComfyUI backend in
tiers: load, core smoke, mount, save/reload, connectivity, dynamic inputs,
auto-run, curated run and regression workflows, interaction profiles and
output hashes. `scripts/cloud-manifest.ts` and
`tools/ci/src/customNodeShard.ts` / `customNodeQuarantine.ts` build the
manifest and its shards. Litegraph compatibility fixtures model the behaviour
of popular extensions. The suite must stay red on any frontend change that
breaks a pack, without being made green by environment noise or silently
shrinking its corpus. How to run the suite and add a pack is in
`docs/custom-node-regression-suite.md`.

These decisions were recovered from code comments in the comment purge.

## Decision

### Coverage fails closed

- `manifest.ts` requires every coverage field explicitly. `expectedExtensions`
  must be present (an empty array is the deliberate "no healthy boot
  registration" declaration), because backend nodes can register while the
  pack's JS silently fails to load. `expectedNodeCount` is exact in both
  directions, because the all-nodes tiers derive their corpus from the live
  backend and a pack that registers fewer nodes would otherwise shrink
  coverage while CI stays green. `cannotRunAlone` is asserted both ways.
  `tiers` values are validated so a typo cannot drop a tier.
  `unjoinedYamlPacks` is a required, reviewed record because the snapshot
  cannot tell "registers nothing" from a broken dirname mapping.
- `pack` must be a plain path segment: CI installs into `custom_nodes/<pack>`
  and attribution keys on that directory via `python_module`. `repo` must be
  non-empty and `pin` a full 40-character SHA so failures happen at load, not
  mid-clone.
- `expectedNodes` use runtime `class_type`/`object_info` keys, not Python
  class names.
- Stale `AUTOGROW_CASES` entries fail on every shard; whether a shard runs the
  pack is a separate question.
- `typePairing` records slots it cannot address (`unknownSlots`,
  `unknownShapes`) and fails on them, so a schema change cannot shrink the
  corpus. `connectivityExpectations` lists packs too small to pair with
  themselves by exact node count; a pack that grows past it must leave the
  list.
- `loadPackProfiles` returning null fails in compare mode; an uncovered pack is
  the failure this suite exists to prevent. `comparePackProfiles` reports
  missing files, new nodes, removed nodes and drifted deltas.
- Every recorded failing-pair expectation must still be observed failing in
  its recorded way. An entry whose pair now passes, or is no longer planned,
  fails as stale so it cannot hide a fixed bug.

### Manifest generation (`scripts/cloud-manifest.ts`)

- Pack ids in the YAML and snapshot dirnames match only up to case and
  separators (`joinKeyOf`).
- `CloudExtensionSentinels` holds one boot-registered extension per pack, read
  from the JS Cloud serves at `/extensions/`. One sentinel proves the pack
  loaded; asserting the full set would fail on conditionally registered
  extras.
- `CloudCannotRunAlone` is calibrated from gate-run failures and kept as a
  sidecar so regeneration preserves it.
- The default two node sentinels are alphabetical; a curated overlay may name
  the workflow's own nodes instead, but they must still be registered in that
  environment.
- A YAML pack with no snapshot nodes is recorded in the manifest for review
  rather than thrown on, so it does not block every other pack's row.

### Pack list, backend, shards and quarantine

- The pack list (`core` or `cloud`) and the backend under test (`local` or
  `cloud`) are separate settings. The local gate runs Cloud's pack list
  against a local backend that serves nodes Cloud disables, so
  `localExpectations` records that difference and never applies against
  Cloud. Nodes are not disabled locally to imitate Cloud.
- `packIdentity` reports what a pack is pinned to regardless of form: a git
  commit for core rows, `owner/repo@sha` or registry `id@version` for cloud
  rows.
- `shardOf` balances by `expectedNodeCount` with greedy
  longest-processing-time, not by pack count; round-robin striping produced a
  4.86x spread and the slowest shard sets the run time.
- Shards are assigned over the full manifest and excluded packs are dropped
  afterwards. Packs in a shard share one Python environment, so neighbours
  change which optional imports resolve and how many nodes a pack registers;
  packing the filtered list moved 26 of 81 packs when four left quarantine.
- The workflow's install loop and the specs both read the shard's slice from
  `loadManifest()`; the workflow never re-derives the stripe.
- Quarantine removes a pack from coverage, so every source failure is
  rechecked against the live world and a fixed entry fails the run. Hardware
  exclusions cannot be rechecked on the CPU runner; they stay listed in every
  Actions summary with the GPU work needed to restore them.
- Pack-specific expectations apply only where the pack is installed;
  elsewhere the core sweep still runs and the absence is reported, never
  faked as pass or fail. A shard only judges expectation keys whose node types
  it actually has. Whether a pack exists is a manifest-wide fact; whether this
  shard owns it is a separate question. Expectation keys split the slot name
  from the right because node types contain dots.

### The `custom-nodes` Playwright project

The project runs in its own job (`ci-tests-custom-nodes.yaml`) with
`--workers=1`. The auto-run tier waits for the whole backend queue to go quiet
before it measures, which a parallel shard cannot guarantee. It keeps traces
on failure because a red run needs six installed packs and a live backend to
reproduce. Curated run workflows need the backend started with
`--cache-none`, or repeat runs classify as PARTIAL.

### Running prompts on a shared backend

- Backends are shared by workers and CI runs. `trackSubmittedPrompts` records
  this page's prompt ids, and `drainBackendToIdle` cancels and waits only for
  those, in `afterEach` while the test's page is still open so late events
  land there. It refuses to run without the ledger. It waits for in-flight
  response parsing first and repeats cancellation because a pending entry can
  be promoted to running between read and delete. `waitForQueueQuiet` waits
  for other clients' work without cancelling it.
- The suite restores a pre-seeded blank draft instead of the default graph,
  whose model references error on a model-less backend, and keeps every error
  surface enabled because it exists to see errors.
- A run is green only when every user-visible error surface (`errorSurfaces`)
  is empty at the readiness boundary; the harness self-check proves the
  selectors live by forcing an execution error.
- `LocalDesktopTarget` captures the `/prompt` response itself because
  `app.queuePrompt` swallows a rejection and returns false; the status
  decides attribution. The `executing` event carries a bare node-id string
  while other events carry objects.
- `executedNodesFrom` counts `executing` and `execution_cached`; counting only
  the first makes the verdict depend on cache temperature. `executed` is
  excluded because it replays for cached nodes without naming them.
  `outputsByNode` proves data reached each output node.

### Classifying nodes and pairs

- Auto-run: `forceInput` makes an input a socket in every form, combos
  included. Transformed (V2) defs carry combos as `'COMBO'` with options in
  the opts object; no static option list (empty or `remote`) is classified
  with empty model scans. A union socket is wireable when one member is
  synthesizable, and the member, not the union string, is recorded for the
  chain builder. `SYNTH_PRODUCERS` entries count only when the live backend
  registers the producer. Each prompt holds independent chains so one bad node
  fails a batch, not the tier.
- Pairing mirrors `LiteGraph.isValidConnection` (wildcards match, case
  insensitive, comma unions), while the live sweep still connects through the
  real validator. Wildcard slots are excluded because a wildcard link proves
  reachability, not type interop. Combo slots pair only on an identical option
  set, compared as a set of exact strings, because the validator compares
  only the string `COMBO`; combos with unknown options never pair. Output
  names mirror production (`output_name[i] || output_<i>`, uncoerced).
  `planPairs` picks one deterministic partner per slot; the full cross product
  is opt-in.
- `WIDGET_ONLY_ON_INSTANCE` covers inputs a pack's JS rebuilt as widget-only
  controls; the sweep fails unless the call site declares it applicable.

### Value and output baselines

- Round-trip comparisons index positional `widgets_values` by serialized
  widgets only (`serialize !== false`). When a pack swaps between the array
  and name-keyed record forms, both sides are keyed by widget name before
  comparing; only an array/record pair is reshaped, never array versus absent.
  The reshaped record drops frontend-only widgets as the positional path does.
- Allowed value drift is listed by exact serialized index per mechanism;
  unlisted indices stay strict.
- Interaction profiles store sorted shape deltas, not absolute shapes, so def
  changes from a pin bump do not churn baselines and reordering alone is not
  drift. `INTERACTION_UNSTABLE_NODES` gets entries only from observed
  instability, keyed by mechanism.
- Output hashes hash PNG IDAT chunks only, because ComfyUI embeds the prompt
  as text metadata. File refs collapse to their extension (plus the pixel hash
  for PNG) because filenames carry run counters and video containers embed
  timestamps; sibling keys are kept. A value counts as a file ref only with
  `type` or `subfolder`. A baseline file records the core and run that created
  it; adding or replacing a workflow keeps that `recordedAt`, so it does not
  identify the run behind each workflow's hashes. `recordObservedHashes`
  reads, merges and writes the file on disk because Playwright restarts the
  worker after each failing record test.

### Console error ledger

- Allowlisted console errors are scoped to the pack that owns them,
  case-folded by pack key (some backends lower-case the install dirname), and
  matched by mechanism rather than class name. Connectivity-tier entries are
  allowed only in that tier, and deterministic ones require observation so a
  fixed mechanism makes the entry stale. In the cross-pack sweep an error is
  ledgered only by a pack whose nodes are in the sweep.
- Prompt-execution errors and `/api/prompt` resource failures seen by the
  mount, persistence and wiring tiers are filtered as strays from a previous
  tier; the executing tiers still assert on them, and visible error surfaces
  are asserted separately.

### Spec tiers

#### Connectivity sweep

The breadth sweep runs under one renderer: graph-API link creation,
`isValidConnection`, and serialize/configure are renderer-independent. The
curated drag test covers pointer wiring under both renderers. Plans come from
`object_info`, but pack JS can rebuild a declared input as widget-only
(rgthree `Seed.seed`); those inputs are excluded, while an input missing as
both slot and widget still fails. The drag pass uses the first planned pair
whose slots materialise, addresses slot dots by key to avoid shared-label
ambiguity, and anchors on `ImageBatch`'s second IMAGE input so a fallback to
the first compatible slot is detected.

#### Smoke and regression proof

Core smoke uses a core-only, model-free workflow; the bundled default
template references models a scoped backend lacks. Backend registration does
not prove a pack's frontend JS loaded, so the regression tier asserts the
pack's boot-registered extensions arrived in the browser. Curated workflows
must contain every expected node type before running, display sinks whose
`executed` event carries a ui payload prove data arrived (console-only sinks
get execution-completed proof only), and failure messages surface either the
`ExecutionError` or the `VALIDATION_FAIL` node errors. Positive controls prove
the error-overlay selectors and the `pageerror` listener still detect
failures.

#### Dynamic-input tier

Autogrow behaviour lives in pack JS (`onConnectionsChange`), not
`object_info`, so a dedicated tier asserts connect grows and disconnect
shrinks. Both the drag and programmatic connect paths run because they use
different pipelines and Impact's handler inspects the call stack. Both
renderers run because a Vue reactivity gap can grow the graph-side array
without rendering the row; growth and shrink are asserted on rendered rows.
One curated node per mechanism; disconnect runs programmatically only. The
link must land on the last input so hit-test fallback is surfaced.

### Clean-room extension fixtures

Extension compatibility fixtures such as `rgthreeLifecycleCompatFixture`
(`src/lib/litegraph/test/fixtures/`) are clean-room models built from the
extension's observable public behaviour. They contain no code copied from the
extension, and future extension fixtures follow the same rule.

## Consequences

- Adding a pack means filling every manifest field, scoping expectations to
  its node types, and recalibrating counts alongside pin or core changes; the
  suite will not infer them.
- Ledgers and baselines shrink only with evidence; any growth is reviewed.
  Fixed bugs force their expectation entries to be removed.
- Third-party pack bugs recorded in the ledger are candidates for upstream
  reports, not frontend fixes.
- A shard reports only on what it installed; full coverage requires every
  shard to run.
- The suite is slow and serial by design.
- The positive controls must be kept green, or the suite's clean assertions
  lose meaning.
- Fixtures carry no third-party licence obligations; reviewers reject fixtures
  that copy extension source.
