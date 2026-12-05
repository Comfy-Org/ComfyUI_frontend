# ADR-EXECUTION-0090: Prompt Payload, Execution Errors, and App-Mode Output Tracking

Date: 2026-12-05

## Status

Accepted

## Context

`graphToPrompt` builds the payload the backend executes. Validation errors come
back over HTTP locally and over WebSocket on Cloud. `executionStore` tracks
running jobs, and linear (app) mode shows in-progress and finished outputs for
the active workflow while jobs from other tabs may run at the same time. These
decisions cover the `execution` and `linear-mode` domains and were recovered
from code comments in the comment purge.

Routing websocket frames and attributing jobs and errors to workflows is
recorded in ADR-EXECUTION-ROUTING-0049. The two widget serialize flags are
recorded in ADR-ECS-WIDGETS-0023.

## Decision

### Prompt payload (`graphToPrompt`)

- `widget.options.serialize` decides whether a widget is included in the API
  prompt, independently of `widget.serialize` (see ADR-ECS-WIDGETS-0023).
- The prompt format reserves arrays for node connections. Array widget values
  are wrapped as `{ __value__: [...] }` and curve values as
  `{ __type__: 'CURVE', __value__ }`; the backend unwraps them during
  execution.
- `unwrapExportedWidgetValue` reverses the wrapping when `loadApiJson` imports
  an API prompt. It unwraps any object with a `__value__` key whose value is an
  array or whose `__type__` is `CURVE`, even when the object has other keys;
  any other object passes through unchanged.
- `_meta` is ignored by the backend. It carries the node title and pack
  identity (`cnr_id`) so a re-imported prompt can offer to install or locate
  missing node types.

### Pre-1.16 workflow values

Since frontend 1.16 (PR #3326) a `forceInput` input is no longer a widget.
`migrateWidgetsValues` strips the dummy widget values that older workflows
serialized, and `compressWidgetInputSlots` emits the legacy widget-conversion
serialization format.

### Validation errors

- Cloud queues prompts asynchronously, so validation errors arrive through
  `execution_error` rather than an HTTP response, either as relayed
  `node_errors` or as JSON embedded in `exception_message`.
- Account precondition errors open their own modal and stay out of the error
  panel.

### Auto-clearing errors

`SIMPLE_ERROR_TYPES` lists errors cleared when the user changes a value or
makes a connection. A type added there must be checked against
`isValueStillOutOfRange`, so a widget change (`clearSlotErrorsWithRangeCheck`)
does not clear a range error while the value is still out of range. A
connection (`clearSimpleNodeErrors`) clears the slot's simple errors, range
errors included, without that check.

### Primary running node

The primary running node is the one that started last, because lazy switches
stay `running` on older backends. Start order is tracked per event, before
frame coalescing.

### App-mode output tracking (`linearOutputStore`, `OutputHistory`, `DropZone`)

- The store watches `activeJobId` and the job-to-workflow path mapping
  together. The mapping can arrive after `activeJobId`, because
  `execution_start` comes over the WebSocket and the mapping comes from the
  queuePrompt HTTP response (`storeJob`). `onJobStart` fires once both are
  known, and `trackedJobId` prevents a second start when the mapping arrives
  after the id.
- On returning to app mode, the store tracks the current job only if it belongs
  to the active workflow; otherwise it would adopt another tab's job. Latent
  previews that arrived while away are re-applied only for a job of the active
  workflow.
- `resolveIfReady` keeps in-progress items visible until the caller reports
  that history outputs have loaded. Removing them as soon as the history asset
  appears would leave a gap where neither renders.
- On load or tab switch the most recent item is selected: this workflow's
  in-progress items first, then history. The global pending slot is skipped
  because it may belong to another workflow.
- Once playable media is shown, the drop zone renders a `<div>` instead of a
  `<button>`, because video controls and `AudioPreviewPlayer` buttons nested
  in a `<button>` are invalid markup. Drops stop propagation so global handlers
  do not create a new node.

## Consequences

- The prompt payload is a backend contract: the wrapper shapes, `_meta` and the
  serialize flags must not change without a backend change.
- Validation-error handling must cover both the HTTP and the `execution_error`
  paths.
- Output tracking must not assume `activeJobId` and the workflow path arrive in
  order. Any new selection or preview path must check that the job belongs to
  the active workflow.
