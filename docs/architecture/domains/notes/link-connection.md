# Link connection notes

Constraints that code in the `link-connection` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Drag operations

- `LinkConnector.state` is a plain object that is the source of truth for a drag and may be replaced or proxied; it is dereferenced at the start of each operation and never held across functions. `state.connectingTo` is `undefined` while idle, and a change to it marks the start or end of a link drag.
- `LinkConnector` keeps populating the deprecated `LGraphCanvas.connecting_links` for legacy extensions; Litegraph ignores its contents.
- `FloatingRenderLink` and `MovingLinkBase` are short-lived drag-state objects whose references are discarded on drop.
- Moving a link from a subgraph input node does not dispatch `before-move-input`, because that event cannot carry a `ToInputFromIoNodeLink`.
- `anchorRerouteChain` runs whenever a real link connects through a reroute chain, so the chain stops floating and the floating link ending at its last reroute is removed.
- `RenderLink` capability checks return `false` instead of throwing.
- Floating-terminus checks run before a new link is created, because creating it clears the floating marker.
- A floating link is disconnected before re-targeting, or the target slot's cleanup would remove it.
- A Vue slot drag-connect records its own undo snapshot on drop (`useSlotLinkInteraction`, #18117), so undo right after it restores the pre-wire state.
- Output drops on a reroute resolve once, before connecting, because connecting re-anchors the chain and changes membership; results are filtered before any connection is re-created.

## Slot link bookkeeping

- `removeOutput` renumbers the following output links in ascending slot order, because each decrement re-keys a link onto an index already processed.
- `outputLinks` returns a snapshot, so callers may disconnect links while iterating it; `updateLinkEndpoints` applies every endpoint patch or none.
- `realignInputLinkSlots` repeats its passes, because dynamic inputs may grow more named slots in response to moved connections.

## Link-release suggestions

- `slotDefaultTypes` registers a node's input types for link-release suggestions only when they are required and socket-backed, descending into dynamic controls; its output types are registered as node search reports them, without that restriction.
