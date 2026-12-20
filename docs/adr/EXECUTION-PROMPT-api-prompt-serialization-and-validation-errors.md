# ADR-EXECUTION-PROMPT-api-prompt-serialization-and-validation-errors: API prompt serialization and validation errors

Date: 2026-12-05

## Status

Accepted

## Context

`graphToPrompt` builds the payload the backend executes, and validation
errors come back over HTTP locally and over WebSocket on cloud. These records
were moved out of code comments when the repository adopted a no-comments
policy.

## Decision

### Widget serialization flags

`widget.options.serialize` controls inclusion in the API prompt, checked in
`graphToPrompt`. `widget.serialize` controls workflow persistence, checked by
`LGraphNode`. They are independent.

### Array widget values are wrapped

The prompt format reserves arrays for node connections. Array widget values
are wrapped as `{ __value__: [...] }`, and curve values as
`{ __type__: 'CURVE', __value__ }`; the backend unwraps them during execution.
`unwrapExportedWidgetValue` reverses this when `loadApiJson` imports an API
prompt. It unwraps any object that has a `__value__` key when that value is
an array or the object's `__type__` is `CURVE`, even when the object has other
keys; any other object passes through unchanged.

### `_meta` carries pack identity

The backend ignores `_meta`. It carries the node title and pack identity
(`cnr_id`) so a re-imported prompt can offer to install or locate missing
node types.

### Cloud validation errors

Cloud queues prompts asynchronously, so validation errors arrive through
`execution_error` rather than an HTTP response, either as relayed
`node_errors` or as JSON embedded in `exception_message`.

### Auto-clearing errors

`SIMPLE_ERROR_TYPES` lists errors cleared when the user changes a value or
makes a connection. A type added there must be checked against
`isValueStillOutOfRange`, so a widget change (`clearSlotErrorsWithRangeCheck`)
does not clear a range error while the numeric value is still out of range. A
connection (`clearSimpleNodeErrors`) clears the slot's simple errors, range
errors included, without that check.

### Pre-1.16 workflow values

Since frontend 1.16 (PR #3326) a `forceInput` input is no longer a widget.
`migrateWidgetsValues` strips the dummy widget values serialized by older
workflows, and `compressWidgetInputSlots` emits the legacy widget-conversion
serialization format.

## Consequences

The prompt payload is a backend contract: wrapper shapes, `_meta`, and the
serialize flags must not change without a backend change.
