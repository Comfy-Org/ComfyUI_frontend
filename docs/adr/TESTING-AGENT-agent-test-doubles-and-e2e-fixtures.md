# ADR-TESTING-AGENT-agent-test-doubles-and-e2e-fixtures: Agent Test Doubles, DOM Limits, and E2E Fixtures

Date: 2026-12-05

## Status

Accepted

## Context

The agent panel unit tests use module mocks and happy-dom. Some test shapes exist only to avoid a fake that passes while production breaks, or to work around a happy-dom gap. Agent browser specs drive the real panel and CRDT follower against a fake doc host, recorded conversations and saved-workflow mocks, and several fixture choices exist because of how the follower, the conversation store and the generated contract behave. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Unit test doubles and DOM environment limits

**Mocks capture and never re-implement.** The `attachDocOpMinter` stub records `deps` only. Copying the real body's behavior, such as the doc-bound probe registration, would let tests pass against the copy while the real code breaks. That behavior is tested against the real function in `docOpMinter.test.ts`.

**Id generators count up.** The mocked `uuid.v4` returns increasing values, so a cached id shows up as a repeat.

**Drag events are hand-built.** happy-dom aliases `DragEvent` to `Event` and drops the `dataTransfer` init. Its `DataTransfer.types` lists item MIME types instead of the browser's `Files` marker.

**Anchor navigation is cancelled.** happy-dom follows a `target="_blank"` click by loading the page in a detached frame with its own fetcher. That load bypasses the network guard in `vitest.network.setup.ts` and any `window.open` spy. Tests cancel the default action in the capture phase and let the click propagate.

### E2E harness and recording fixtures

#### Generated contract

- `AdmissionTypeFor` transcribes the 402 to `PAYMENT_REQUIRED` and 503 to
  `SERVICE_UNAVAILABLE` mapping because the generated `AgentPostMessageErrors`
  maps both to one type. A new admission status maps to `never`, so a mock
  using it fails instead of inheriting a default.
- `AgentAdmissionDenialMock` intersects the generated type instead of using
  `Omit`, so `message` and `reason` keep their generated types.

#### Recordings

- `zWorkflowJson` validates the guaranteed fields and passes the rest through,
  because `WorkflowJSON` and `WorkflowNode` declare index signatures.
- `missingValue` checks the projection as JSON: the persisted draft is that
  JSON, so a value JSON cannot carry never reached the document.
- Expected panel output is written explicitly per recording, so the replay
  never predicts production rendering. Links rebased onto the page's API base
  are written as `{apiBase}`.
- The recording loader test reads from `process.cwd()` because
  `import.meta.url` is not a file URL under Vitest.

#### Follower and host fixtures

- Multi-autogrow targets and spare slots are identified by input name: autogrow
  growth during `configure()` does not preserve the seed's input order.
- `absentWidget` is declared `forceInput` so it stays a declared but unbuilt
  widget, which the follower must still report (#24052).
- The follower renders widget values only for classes the pinned catalog
  names, so fixture catalogs list each class's real widget order (`LoadImage`,
  `Load3D` in `widgets_values` order).
- `AGENT_NODE_IDS` are fixed and outside the range the canvas allocates, as the
  applier's own mint is.
- The Load3D harness enables Vue nodes because only the Vue renderer projects
  follower edits onto the canvas, and maps `extra: null` to undefined because
  the multiplayer seed schema rejects null.
- `seedAsComfyWorkflow` loads the host doc's seed into the target tab because
  the backend mints the host doc from the workflow the frontend posts; both must
  start with the same nodes.
- `AgentRemoteApplyHarness` keeps chat frames and `doc_update` frames on
  separate controls (`applyOnHost`, `broadcast`) so a spec can show what the
  user sees when only one half arrives. A tool row's terminal state is the
  absence of the streaming spinner glyph.

#### Timing and reload

- A frame is routed only after the conversation store holds the ack's
  `message_id`; `sendPrompt` and `sendTurn` wait for the user bubble or the
  assistant placeholder before the host answers, otherwise the frame is dropped
  without retry.
- The multi-autogrow harness saves under an explicit name because a reload
  always offers a fresh tab named "Unsaved Workflow". On reload it answers the
  workflow's `sidebar-file` with 409 so persisted history does not rebind and
  overwrite the deliberately corrupted file, waits for the agent gate to settle
  because the panel restores its open state itself, reopens the workflow's tab
  because the follower only subscribes while its bound workflow is active, and
  does not wait for resubscription because a reload drops the page-session
  binding by design (PR #16849).

## Consequences

- New agent tests must use these patterns, or check that happy-dom has fixed the gaps.
- Fixture data must change with the generated agent contract and the
  follower's catalog rules; a mismatch shows up as a refused mock or an
  unrendered widget.
- Harness waits are tied to store and follower behaviour; if routing stops
  requiring the ack id or reload starts rebinding, these waits can be removed.
