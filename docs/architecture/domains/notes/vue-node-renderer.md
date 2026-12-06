# Vue node renderer (shared technical module) notes

Constraints that code in the `vue-node-renderer` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Layout and state

- `ensureCorrectLayoutScale` normalizes workflows saved by older Vue node renderers, whose positions are multiplied by 1.2, back to LiteGraph coordinates once per graph and marks them normalized; the 1.2 scale is applied visually by CSS afterwards.
- `nodeHasError` reads node error state from the error stores, because `node.has_errors` is not reactive and would stay set.
- A subgraph node has no advanced section of its own, so its advanced toggle uses the side panel: it closes the properties panel if open, whichever section is selected, and otherwise opens it focused on `advanced-inputs`.
- Rendered node size is `Math.max(explicitSize, contentSize)` (`refreshNodeGeometry`), a non-decreasing floor fed by one shared `ResizeObserver`, so stale measurements replayed by a tab-visibility cycle must not re-latch it (PM-1304, PM-1312).
- A Vue node shows its per-node context-menu items only after a header selection click, so specs click before right-clicking (`ContextMenu.openForVueNode`).
- `layoutVueNodeBody` returns rows and slot anchors in body coordinates, relative to the body's top-left corner, not node or graph coordinates: input anchors sit at the slot inset from the left, output anchors at the slot inset from the right, and row `y` values start below the body's top padding.
- A body layout's `slack` is the height the widget rows are allocated above their minimums, less the height of media rows that have no user height; `LGraphNode.vue` hands it to `useNodeResize` as `rowSlack`, which subtracts it from the measured minimum content height.
- When the `LivePreview` URL changes, the error state resets but the last dimensions are kept, so the "Calculating dimensions" text does not flicker during live preview.

## Slot link drag

- `slotLinkDragContext` keeps per-drag caches and pointer-move batching in a non-reactive context so high-frequency data stays out of reactive UI state.

## Node element keys

- `GraphCanvas` renders one node component per `nodeDataStore` record of the current graph, keyed by `nodeData.id`, so an element survives the `LGraphNode` recreation that `LiveGraphApplier` and CRDT frame replacement do freely. Media previews such as `VideoPreview` keep playback state only in their DOM elements, and keying by `LGraphNode` instance or a per-load token would remount every node on each recreation or new CRDT lineage, restarting playback and flickering the canvas.
- An element is lost if its id is missing from the current graph's records for a single render, so `replaceOnNextFrame` clears nothing until the replacement frame arrives and graph replacement must not clear records before it.
- The node element list exists only while `TransformPane` is mounted, so turning Nodes 2.0 off unmounts every element whatever the ids.
- Switching to a graph without a node's id removes its element even though the record stays in the store, and switching to a graph with a node of the same id reuses the element for that other node.
