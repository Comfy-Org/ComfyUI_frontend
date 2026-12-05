# ADR-TESTING-UNIT-0107: Vitest Configuration, happy-dom Limits, and Litegraph Test Rules

Date: 2026-12-05

## Status

Accepted

## Context

The Vitest section of `vite.config.mts` sets coverage floors and environment
options whose reasons are not visible in the values. `vitest.setup.ts` blocks
network access from unit tests, and `src/vitestSetup.test.ts` keeps that guard
covered. Unit tests run in happy-dom, which differs from a browser in ways that
shape several test doubles. Litegraph tests build fixtures and assertions in
ways a reader cannot recover from the test code. The general network-guard
rules are in `docs/guidance/vitest.md` ("No Real Network") and are not
repeated here.

These decisions were recovered from code comments in the comment purge.

## Decision

### Vitest configuration

- **Critical coverage bucket.** `CRITICAL_COVERAGE_GLOB` is one brace glob so
  Vitest aggregates all critical directories into one thresholds bucket
  instead of one per glob.
- **Agent panel floor.** `AGENT_PANEL_COVERAGE_THRESHOLDS` sit about three
  points under the measured coverage of `src/workbench/extensions/agent`
  (re-measured 2026-10-22: 95.88 % statements, 91.70 % branches, 96.69 %
  functions, 97.51 % lines), roughly one large untested file of headroom. The
  config throws if the root directory moves, so the bucket cannot silently
  match zero files.
- **Timezone.** `TZ` is pinned to UTC, as in CI, so date assertions do not
  depend on the contributor's timezone.

### Network guard coverage

- Only absolute http(s) `fetch` calls are rejected; other schemes such as
  `data:` reach the real fetch.
- With subresource loading disabled, an element such as `<script src>` errors
  synchronously. Any asynchronous behaviour there means scripts are reaching
  the network again.
- The guard tests in `src/vitestSetup.test.ts` stay. A new happy-dom loading
  path must be checked against the guard.

### Test doubles

- **Mocks capture and never re-implement.** A stub such as the
  `attachDocOpMinter` mock records its `deps` only. Copying the real body's
  behaviour (for example the doc-bound probe registration) would let tests
  pass against the copy while the real code breaks; that behaviour is tested
  against the real function (`docOpMinter.test.ts`).
- **Id generators count up.** A mocked `uuid.v4` returns increasing values, so
  a cached id shows up as a repeat.

### happy-dom limits

- **Drag events are hand-built.** happy-dom aliases `DragEvent` to `Event` and
  drops the `dataTransfer` init. Its `DataTransfer.types` lists item MIME
  types instead of the browser's `Files` marker.
- **Anchor navigation is cancelled.** happy-dom follows a `target="_blank"`
  click by loading the page in a detached frame with its own fetcher. That
  load bypasses the network guard and any `window.open` spy. Tests cancel the
  default action in the capture phase and let the click propagate.
- **Animations are asserted in a browser.** happy-dom reports
  `animationName: 'none'` for the shimmer shorthand, so the animation contract
  is asserted in Playwright with an explicit reduced-motion preference.
- **File paths come from `process.cwd()`.** `import.meta.url` is not a file
  URL under Vitest, so tests that read fixtures from disk (such as the agent
  recording loader test) resolve from `process.cwd()`.

### Litegraph test harness

#### Fixtures must exercise the code

- Register fixture node types. Without them `createNode` returns null, every
  node takes the error branch, and `serialize()` echoes the input back, so no
  node assertion can fail. Round-trip helpers assert that no node has
  `has_errors`. An interior node used across a reload must have a registered
  type, or the reload is silently empty.
- Compare entities whole, not by id or count. Ids survive regressions that
  drop inputs, outputs, widget values, titles, `parentId`, `linkIds` or `pos`.
- Guard against vacuous comparisons: assert the "before" collection is
  non-empty, add groups to fixtures that ship `groups: []`, and assert nesting
  preconditions before asserting absence.
- Property tests of an id allocator also assert the partition invariant and
  cross-call uniqueness directly. Comparing against random samples alone
  passes a constant or repeating allocator.

#### Graph identity in fixtures

- Give a fixture graph a real id. `configure` promotes the zero UUID of a bare
  `new LGraph()` to a fresh one, which changes graph identity on the first
  restore.
- Test helpers that create a `SubgraphNode` without `add()` reserve its id in
  `parentGraph.state.lastNodeId`, so a later `add()` does not mint a
  duplicate.
- Bulk-add nodes with `skipComputeOrder: true`, then call
  `updateExecutionOrder()` once, as `LGraph.configure` does. Recomputing
  execution order per node is O(n²), and skipping the final call leaves the
  new nodes out of the execution order.
- A failed-configure fixture uses a reroute whose link does not exist. A
  completed load discards it, so its presence marks how far the load got.

#### Value semantics in assertions

- Vitest `toBe` uses `Object.is`, so `-0` and `0` differ. Take `Math.abs`
  before a modulo check on negative values.
- `legacyMenuCompat` diffs menu items by reference using a set. Base menu
  items must be cached objects so that unchanged items compare equal.

## Consequences

- The agent floor must be re-measured when the panel changes substantially.
- Code that depends on fetching subresources cannot be unit-tested as is.
- New tests use these doubles and workarounds, or first check that happy-dom
  has fixed the gap.
- Litegraph tests fail when the behaviour they cover breaks, instead of
  passing on empty or echoed data.
