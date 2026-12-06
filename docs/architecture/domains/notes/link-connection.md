# Link connection notes

Constraints that code in the `link-connection` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Drag operations

- `LinkConnector.state` is a plain object that is the source of truth for a drag and may be replaced or proxied; it is dereferenced at the start of each operation and never held across functions.
- `RenderLink` capability checks return `false` instead of throwing.
- Floating-terminus checks run before a new link is created, because creating it clears the floating marker.
- A floating link is disconnected before re-targeting, or the target slot's cleanup would remove it.
- Output drops on a reroute resolve once, before connecting, because connecting re-anchors the chain and changes membership; results are filtered before any connection is re-created.

## Link-release suggestions

- `slotDefaultTypes` registers a node's input types for link-release suggestions only when they are required and socket-backed, descending into dynamic controls; its output types are registered as node search reports them, without that restriction.
