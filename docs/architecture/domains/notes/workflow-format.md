# Workflow document format notes

Constraints that code in the `workflow-format` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## API prompt payload

- `graphToPrompt` wraps array widget values as `{ __value__: [...] }` and non-null curve values as `{ __type__: 'CURVE', __value__ }` (a null or undefined curve value passes through unwrapped, so `undefined` drops the input), because the prompt format reserves arrays for node connections; the backend unwraps them, so the shapes must not change without a backend change.
- `unwrapExportedWidgetValue` reverses the wrapping when `loadApiJson` imports an API prompt: it unwraps any object with a `__value__` key whose value is an array or whose `__type__` is `CURVE`, even when the object has other keys, and passes any other object through unchanged.
- The prompt's `_meta` is ignored by the backend; it carries the node title and pack identity (`cnr_id`) so a re-imported prompt can offer to install or locate missing node types.
