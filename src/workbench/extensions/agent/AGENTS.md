# Agent Surface Guidelines

## Browser-test coverage

A change in here that alters what a person sees — in the agent panel, on a
workflow tab, or on the canvas — gets a browser test in the same PR. Vitest
does not substitute: a store or composable test cannot show that the row
appeared, the tab was marked, or the node landed.

**Default route:** add to or extend a spec under `browser_tests/tests/agent/`.
Read a nearby spec first — there are roughly 300 of them, so the pattern you
need usually exists already. `pnpm comfy-test plan --description "<what to
test>"` prints a scaffold. Set its `test-file` under
`browser_tests/tests/agent/` and choose a nearby Agent spec as the seed before
handing the plan to `playwright-test-generator`. Commit the generated spec on
the source change’s branch so it lands in the same PR. Use `@cloud` for cloud scenarios and
`@oss` for local Chromium scenarios. Keep those tags on separate tests.

**Recorded conversation replay** is only for behaviour that needs a real model
turn, where recorded `agent_*` frames and tool results have to land on the
graph. It needs a cloud capture, so do not reach for it when a fixture can
stage the state.

Both routes, and how to choose:
[`docs/guidance/playwright.md`](../../../../docs/guidance/playwright.md#agent-surface-coverage).

The CRDT follower boundary, the invariants it protects, and the distribution
rules for this directory are in
[`docs/adr/CRDT-FOLLOWER-0025-in-app-agent-crdt-follower-and-distribution-resolved-boundaries.md`](../../../../docs/adr/CRDT-FOLLOWER-0025-in-app-agent-crdt-follower-and-distribution-resolved-boundaries.md).
