# ADR-NODE-DEFS-object-info-parser-tolerates-backend-and-custom-node-shapes: Object info parser tolerates backend and custom-node shapes

Date: 2026-12-05

## Status

Accepted

## Context

`@comfyorg/object-info-parser` validates `/object_info` and migrates V1 node definitions to V2. Backend serialisation and custom nodes produce shapes the core schema would not choose. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- Input spec tuples may omit options because the backend serialises `("IMAGE",)` as `["IMAGE"]` (`zInputSpecTuple`).
- Numeric inputs accept a list default because many node authors pass lists through INT/FLOAT inputs.
- `input.hidden` is accepted as an arbitrary record: the frontend does not use it, but custom nodes pass values through it.
- The autogrow template `min` (`zAutogrowOptions`, `template.min`) is optional although the backend declares it mandatory with a minimum of 1.
- V2 CHART inputs carry `chartType`, because `type` is the discriminator key (`transformInputSpecV1ToV2`).
- A bare `[COMFY_DYNAMICCOMBO_V3, undefined]` tuple migrates to an empty options list; synthetic subgraph-blueprint node definitions produce it.
- `zDynamicComboSpecV2` leaves `options` unvalidated so one malformed option does not discard its siblings; consumers validate each with `zDynamicComboOption`.
- `DYNAMIC_CONTROL_TYPES` enumerates container and constraint input types once, and registries keyed by `DynamicControlType` make a missing entry a type error.

## Consequences

Tightening any of these schemas can reject node packs that load today; check the custom-node ecosystem first.
