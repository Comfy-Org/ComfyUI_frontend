# Workflow document format notes

Constraints that code in the `workflow-format` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Workflow document schema

- `validateComfyWorkflow` parses `version: 1` with the version 1 schema and every other version, including an unknown one, with the 0.4 schema.
- A graph `id` is generated on load when absent. `revision` is never incremented automatically; it is for a downstream save function.
- `definitions.subgraphs` holds each subgraph's base definition, which is what opening or editing it shows; a graph's `subgraphs` array holds the placed instances.
- In the 0.4 array-link format, a link's parent reroute comes from a `zComfyLinkExtension` object outside the link array.
- A subgraph I/O slot `id` is internal and never changes once instantiated. Its `type` is a string only, without the legacy numeric types nodes support. `linkIds` is undefined when the slot is unconnected, and an output slot has at most one link.
- A subgraph's `inputs` act like reroutes with the input side in the parent graph and the output side inside the subgraph, and its `outputs` the reverse. Its `widgets` are node widgets shown on the subgraph node in the parent graph, and its `description` is that node's hover tooltip.
- The handwritten `ComfyWorkflow1BaseType`, `ComfyWorkflow1BaseInput` and `ComfyWorkflow1BaseOutput` interfaces exist only because zod needs explicit types for the recursive subgraph definition, including through ZodEffects.

## API prompt payload

- `graphToPrompt` wraps array widget values as `{ __value__: [...] }` and non-null curve values as `{ __type__: 'CURVE', __value__ }` (a null or undefined curve value passes through unwrapped, so `undefined` drops the input), because the prompt format reserves arrays for node connections; the backend unwraps them, so the shapes must not change without a backend change.
- `unwrapExportedWidgetValue` reverses the wrapping when `loadApiJson` imports an API prompt: it unwraps any object with a `__value__` key whose value is an array or whose `__type__` is `CURVE`, even when the object has other keys, and passes any other object through unchanged.
- The prompt's `_meta` is ignored by the backend; it carries the node title and pack identity (`cnr_id`) so a re-imported prompt can offer to install or locate missing node types.
