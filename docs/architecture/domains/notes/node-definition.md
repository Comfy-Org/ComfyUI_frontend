# Node definition contracts (shared technical module) notes

Constraints that code in the `node-definition` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Tolerated `/object_info` shapes

- `zInputSpecTuple` lets input spec tuples omit options, because the backend serialises `("IMAGE",)` as `["IMAGE"]` (see ADR-NODE-DEFINITION-0091).
- Numeric inputs accept a list default, because many node authors pass lists through INT/FLOAT inputs.
- `input.hidden` is accepted as an arbitrary record; the frontend does not use it, but custom nodes pass values through it.
- `zAutogrowOptions` makes `template.min` optional although the backend declares it mandatory with a minimum of 1.
- `zDynamicComboSpecV2` leaves `options` unvalidated so one malformed option does not discard its siblings; consumers validate each with `zDynamicComboOption`.

## V1 to V2 migration

- `transformInputSpecV1ToV2` gives V2 CHART inputs a `chartType` field, because `type` is the discriminator key.
- A bare `[COMFY_DYNAMICCOMBO_V3, undefined]` tuple migrates to an empty options list; synthetic subgraph-blueprint node definitions produce it.
- `DYNAMIC_CONTROL_TYPES` enumerates container and constraint input types once, and registries keyed by `DynamicControlType` make a missing entry a type error.
