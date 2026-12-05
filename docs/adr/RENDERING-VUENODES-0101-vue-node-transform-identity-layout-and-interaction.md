# ADR-RENDERING-VUENODES-0101: Vue node rendering: transform container, identity, layout and interaction

Date: 2026-12-05

## Status

Accepted

## Context

Vue nodes (Nodes 2.0) render as DOM over the LiteGraph canvas and must line
up with it at every zoom and pan, keep media state across graph updates, and
read workflows saved by older renderers. Their decisions were recovered from
code comments in the comment purge. ADR-CANVAS-0052 sets the frame boundary
for publishing positions; ADR-RENDERING-DOM-0062 governs node markup size.

## Decision

### Transform container (`useTransformState`, `TransformPane`)

- All Vue nodes sit in one container whose CSS transform mirrors LiteGraph's
  `ds.offset` and `ds.scale`; nodes use plain absolute positions, so a
  transform update costs the same at any node count.
- The container uses `scale3d(...) translate3d(...)` with origin `0 0`. CSS
  applies transforms right to left, so this matches LiteGraph's
  `ctx.scale(scale); ctx.translate(offset)`, giving
  `screen = (canvas + offset) * scale`. The 3D functions keep the transform
  smooth with many nodes.
- The transform and `will-change` class change on every frame of a zoom or
  pan. `TransformPane` writes them straight to the element through
  `useCompositedTransform`, not through a template binding, which would make
  Vue diff the pane vnode and every node slot on each frame.
- `useCompositedTransform` mirrors the element's transform in a paused
  animation so the browser updates the compositor directly instead of
  recompositing the page on each change.
- `useTransformSettling` listens for pointerup on `window`, so a release is
  caught even after the pointer leaves the canvas.
- `getGraphRenderAnchor` is computed once per graph instance and cached for
  the graph's lifetime. It serves one-shot normalization passes and does not
  follow later node moves.

### Node element identity (`GraphCanvas`, `VideoPreview`)

`GraphCanvas` renders one node component per `nodeDataStore` record of the
current graph, keyed by node id (`:key="nodeData.id"`). Media previews keep
playback state only in their DOM elements.

- The list exists only while `TransformPane` is mounted, so turning Nodes 2.0
  off unmounts every element whatever the ids.
- While mounted, an element survives as long as its node id stays in the
  current graph's records across renders, including when `LiveGraphApplier`
  recreates the `LGraphNode`. It is lost if the id is missing for one render.
- Switching to a graph without that id removes the element even though the
  record stays in the store; switching to a graph with a node of the same id
  reuses the element for that other node.
- `replaceOnNextFrame` therefore clears nothing until the replacement frame
  arrives.
- Re-keying the list brings back the playback restart and the canvas flicker.

### Legacy layout scale (`ensureCorrectLayoutScale`)

Workflows saved by older Vue node renderers have positions multiplied by 1.2.
They are normalized once per graph back to LiteGraph coordinates and marked
as normalized; the 1.2 scale is applied visually by CSS afterwards. Group
geometry is normalized in place (see ADR-GRAPH-CANVAS-0094, Geometry).

### Node state

- Node error state is read from the error stores. `node.has_errors` is not
  reactive and would stay set.
- A subgraph node has no advanced section of its own, so its advanced toggle
  uses the side panel: if the properties panel is open, it closes the whole
  panel, whichever section is selected; if closed, it opens it focused on
  `advanced-inputs`.
- When the `LivePreview` URL changes, the error state resets but the last
  dimensions are kept, so the "Calculating dimensions" text does not flicker
  during live preview.

### Slot link drag (`slotLinkDragContext`, `resolvePointerTarget`)

- Per-drag caches and pointer-move batching live in a non-reactive context so
  high-frequency data stays out of reactive UI state.
- Touch pointers have implicit pointer capture, so `event.target` stays on the
  element where the touch began. `resolvePointerTarget` uses
  `document.elementFromPoint` and falls back to the target when it returns
  null.

## Consequences

- Per-frame transform values must not go through reactive template bindings.
- Code that needs a live anchor must not use `getGraphRenderAnchor`.
- The node list in `GraphCanvas` must stay keyed by node id, and graph
  replacement must not clear records before the replacement frame.
- Code that reads node errors must use the stores.
