# ADR-RENDERING-VUENODES-vue-node-identity-layout-and-interaction: Vue node identity, layout normalization, and interaction

Date: 2026-12-05

## Status

Accepted

## Context

Vue node components, their layout helpers, and their interaction composables recorded several constraints in code and test comments. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Node element identity (`GraphCanvas`, `VideoPreview`)

`GraphCanvas` renders one node component per `nodeDataStore` record of the current graph, keyed by node id. Media previews keep playback state only in their DOM elements. The list exists only while `TransformPane` is mounted, so turning Nodes 2.0 off unmounts every element whatever the ids. While it is mounted, an element survives as long as its node id stays in the current graph's records across renders; switching to a graph without that id removes it from the rendered list even though the record stays in the store, while switching to a graph with a node of the same id reuses the element for that other node. It survives even when `LiveGraphApplier` recreates the `LGraphNode`, and is lost if the id is missing for one render. `replaceOnNextFrame` therefore clears nothing until the replacement frame arrives. The guarantee rests on `:key="nodeData.id"`; re-keying the list brings back the playback restart and the canvas flicker.

### Legacy layout scale (`ensureCorrectLayoutScale`)

Workflows saved by older Vue node renderers have positions multiplied by 1.2. They are normalized once per graph back to LiteGraph coordinates and marked as normalized; the 1.2 scale is applied visually by CSS afterwards. `LGraphGroup` `pos` and `size` are subarrays of one rectangle buffer, so normalization writes through them instead of replacing them.

### Error state (`nodeHasError`)

Node error state is read from the error stores. `node.has_errors` is not reactive and would stay set.

### Advanced inputs on subgraph nodes

A subgraph node has no advanced section of its own, so its advanced toggle uses the side panel: if the properties panel is open, it closes the whole panel, whichever section is selected; if the panel is closed, it opens it focused on `advanced-inputs`. `NodeFooter` emits `toggleAdvanced` only for non-subgraph nodes, so this handler is not reachable from the footer today.

### `LivePreview` dimensions

When the preview URL changes, the error state resets but the last dimensions are kept, so the "Calculating dimensions" text does not flicker during live preview.

### Slot link drag (`slotLinkDragContext`, `resolvePointerTarget`)

Per-drag caches and pointer-move batching are kept in a non-reactive context so high-frequency data stays out of reactive UI state. Touch pointers have implicit pointer capture, so `event.target` stays on the element where the touch began; `resolvePointerTarget` uses `document.elementFromPoint` and falls back to the target when it returns null.

## Consequences

The node list in `GraphCanvas` must stay keyed by node id, and graph replacement must not clear records before the replacement frame. Code that reads node errors must use the stores.
