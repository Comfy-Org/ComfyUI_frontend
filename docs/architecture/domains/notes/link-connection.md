# Link connection notes

Constraints that code in the `link-connection` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Drag operations

- `LinkConnector.state` is a plain object that is the source of truth for a drag and may be replaced or proxied; it is dereferenced at the start of each operation and never held across functions.
- `RenderLink` capability checks return `false` instead of throwing.
- Floating-terminus checks run before a new link is created, because creating it clears the floating marker.
- A floating link is disconnected before re-targeting, or the target slot's cleanup would remove it.
- Output drops on a reroute resolve once, before connecting, because connecting re-anchors the chain and changes membership; results are filtered before any connection is re-created.

## Link-release suggestions

- `slotDefaultTypes` registers link-release suggestions only for required, socket-backed input types, descending into dynamic controls.
