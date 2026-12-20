# ADR-TESTING-LITEGRAPH-litegraph-test-harness-rules: Litegraph Test Harness Rules

Date: 2026-12-05

## Status

Accepted

## Context

Litegraph unit tests carried comments explaining why fixtures and assertions are built the way they are. A reader cannot recover these reasons from the test code. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Fixtures must exercise the code

- Register fixture node types. Without them `createNode` returns null, every node takes the error branch, and `serialize()` echoes the input back, so no node assertion can fail. Round-trip helpers assert that no node has `has_errors`. An interior node used across a reload must have a registered type, or the reload is silently empty.
- Compare entities whole, not by id or count. Ids survive regressions that drop inputs, outputs, widget values, titles, `parentId`, `linkIds` or `pos`.
- Guard against vacuous comparisons: assert the "before" collection is non-empty, add groups to fixtures that ship `groups: []`, and assert nesting preconditions before asserting absence.
- Property tests of an id allocator must also assert the partition invariant and cross-call uniqueness directly. Comparing against random samples alone passes a constant or repeating allocator.

### Graph identity in fixtures

- Give a fixture graph a real id. `configure` promotes the zero UUID of a bare `new LGraph()` to a fresh one, which changes graph identity on the first restore.
- Test helpers that create a `SubgraphNode` without `add()` reserve its id in `parentGraph.state.lastNodeId`, so a later `add()` does not mint a duplicate.
- Bulk-add nodes with `skipComputeOrder: true`, then call `updateExecutionOrder()` once, as `LGraph.configure` does. Recomputing execution order per node is O(n²), and skipping the final call leaves the new nodes out of the execution order.
- A failed-configure fixture uses a reroute whose link does not exist. A completed load discards it, so its presence marks how far the load got.

### Value semantics in assertions

- Vitest `toBe` uses `Object.is`, so `-0` and `0` differ. Take `Math.abs` before a modulo check on negative values.
- `legacyMenuCompat` diffs menu items by reference using a set. Base menu items must be cached objects so that unchanged items compare equal.

## Consequences

- Litegraph tests fail when the behaviour they cover breaks, instead of passing on empty or echoed data.
