# Node definition contracts (shared technical module) notes

Constraints that code in the `node-definition` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Tolerated `/object_info` shapes

- `zInputSpecTuple` lets input spec tuples omit options, because the backend serialises `("IMAGE",)` as `["IMAGE"]` (see ADR-NODE-DEFINITION-object-info-parser-accepts-ecosystem-shapes).
- Numeric inputs accept a list default, because many node authors pass lists through INT/FLOAT inputs.
- `input.hidden` is accepted as an arbitrary record; the frontend does not use it, but custom nodes pass values through it.
- `zAutogrowOptions` makes `template.min` optional although the backend declares it mandatory with a minimum of 1.
- The `rawLink` and `lazy` input options are backend-only; the frontend accepts them but never acts on them.
- `input_order` lists input names per category (`required`, `optional`, ...), because key order in the serialised JSON is not a reliable widget order.
- `fallbackWidgetsValuesNames` is an ordered list of widget names used only when migrating a workflow without `widgets_values_named`, for nodes whose widget order changed after `widgets_values_named` was introduced.
- Running a node whose definition has `api_node: true` requires login to a Comfy Org account.
- `app.getNodeDefs` hands the node definition store the server's raw `display_name` and description; `ComfyNodeDefImpl` resolves them against the active locale on every read, because translating them at fetch time would freeze node text to the locale active when the definitions were fetched.
- `imageInputName` on an image-upload combo spec is a frontend augmentation that the `uploadImage` extension injects to link the upload button to its filename combo widget; it is not part of the backend node definition contract, and `isImageUploadInput` narrows to it.
- `zDynamicComboSpecV2` leaves `options` unvalidated so one malformed option does not discard its siblings; consumers validate each with `zDynamicComboOption`.

## V1 to V2 migration

- `transformInputSpecV1ToV2` gives V2 CHART inputs a `chartType` field, because `type` is the discriminator key.
- A bare `[COMFY_DYNAMICCOMBO_V3, undefined]` tuple migrates to an empty options list; synthetic subgraph-blueprint node definitions produce it.
- `DYNAMIC_CONTROL_TYPES` enumerates container and constraint input types once, and registries keyed by `DynamicControlType` make a missing entry a type error.
