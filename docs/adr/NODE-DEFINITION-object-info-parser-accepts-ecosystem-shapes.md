# ADR-NODE-DEFINITION-object-info-parser-accepts-ecosystem-shapes: The object_info parser accepts the shapes the ecosystem sends, not the shapes core would choose

Date: 2026-12-05

## Status

Accepted

## Decision

`@comfyorg/object-info-parser` validates `/object_info` and migrates V1 node
definitions to V2. Backend serialisation and custom node packs produce shapes
the core schema would not choose: tuples without options, list defaults on
numeric inputs, arbitrary `input.hidden` records, an autogrow `min` the backend
declares mandatory but omits. The schemas accept these shapes, and container
schemas such as `zDynamicComboSpecV2` leave their children unvalidated so one
malformed entry does not discard its siblings; consumers validate each child
where they use it.

A strict schema would reject a node pack that loads today, and the user would
lose every node in that pack over a field the frontend may not even read.
Permissive parsing keeps the catalogue loading and moves the check to the
consumer that needs the field.

## Considered Options

- Strict schemas matching the backend's declared types: rejected, they break
  packs that load today.
- Strict schemas with per-pack exceptions: rejected, the exception list would
  track the ecosystem by hand.

## Consequences

Tightening any parser schema needs a check against the custom-node ecosystem
first. Each tolerated shape is listed in the node-definition notes.
