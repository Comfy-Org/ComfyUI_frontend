# Graph layout store and spatial index (shared technical module) notes

Constraints that code in the `graph-layout` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Layout store keys and version counters

- Scoped layout keys are `<graphId>:<localId>`. Graph ids are UUIDs and never contain `:`, so `parseLayoutKey` splits on the first `:`; `toScopedLayoutKey` re-brands the plain strings Yjs returns as map keys.
- `layoutVersion` changes only with the Yjs node, group and reroute maps. Link geometry lives in a plain Map that does not bump it, so a cache keyed only on `layoutVersion` needs a separate invalidation source for links. It is a per-peer counter and cannot be compared across peers.
- `nodeGeometryVersion` changes only when a node is added or removed or its position, size or bounds is written, including nested writes via `observeDeep`. Geometry-derived consumers key on it rather than `layoutVersion`, because `setNodeZIndex` runs on every widget pointerdown.
- Version bumps and node-ref triggers happen in the Yjs observers, not in `finalizeOperation`, so local and remote updates follow the same path.
- `nodeCount` reads `ynodes.size`; callers that need only a count use it instead of `getAllNodes()`, which rebuilds the whole layout map.
- `projectReroute` rebuilds a reroute's spatial-index entry from current map state, not the event action, so replayed and remote updates reach the same projection.
- `withActor` stamps actor-less operations synchronously at apply time, so deferred change delivery still carries the scoped actor on `change.operation.actor`.
- `onGeometryChange` delivers, on a microtask, one set of graph ids per Yjs transaction whose node, group or reroute geometry changed, so a group-only or reroute-only edit notifies too.

## Layout store ownership and resets

- Derived slot anchors belong to the rendering node, which publishes them with `setDerivedSlotAnchors`; `clearGraph` leaves them alone. An anchor read through `derivedSlotAnchorOf` is an offset from the node's `pos`, not a canvas position. In Vue mode `getSlotPosition` uses that anchor and falls back to computing the slot from node geometry when none is published.
- Layout attachments key nodes, groups and reroutes inside subgraph definitions by the root graph's id, so `clearGraph(rootGraphId)` drops the subgraph definitions' layout along with the root's.
- `clearViewGeometry` drops only view-local geometry (link geometry, slot offsets, content sizes) and the listeners and queues bound to the graph being left; reroute layouts outlive active-graph switches, and node, group and reroute layout leaves through `detachGraphLayouts`.
- Link geometry is removed per link by `LLink.disconnect`, so `deleteNode` does not clean it up.
- `resetForTests` drops everything, including entries production removes through `detachGraphLayouts`, and desyncs the store if a graph is attached; it is test-only.
- Any new store-owned map states whether graph clears and view clears drop it.
- Z order comes from the store's own counter (`allocateZIndex`), not from a node's position in `LGraph._nodes`.
- `readNodePosition` returns a read-only view; writes to it are not committed.
- `queryLinkSegmentAtPoint` takes the canvas DPR so its hit test agrees with `processMouseDown`'s `isPointInStroke` fallback.

## Layout operations

- Bulk-add paths (paste, insert workflow) call `graph.add(node)` before `node.configure(info)`, and `attachNodeLayout` snapshots `node._pos` into a `createNode` operation synchronously. That snapshot must carry the pasted position, not the constructor default `[10, 10]`, or consumers of the layout change feed (such as the agent CRDT layout-mint port) record the wrong position permanently.
- Legacy LiteGraph node drags write to `layoutStore` every frame, because registration is renderer-independent, so legacy-drag perf includes layout store cost.
- `SetGroupBoundsOperation` carries position and size together as one rectangle, so the two are never written apart.
- `setGap` respaces ordered boxes to a whole-unit gap, anchored on the side away from the dragged handle.
- `OperationMeta.opId` is set only when a remote CRDT follower applies an operation, and carries the originating semantic op's id. Locally originated operations leave it undefined.

## Transform container

- `useCompositedTransform` mirrors the container's transform in a paused animation so the browser updates the compositor directly instead of recompositing the page on each change (see ADR-GRAPH-LAYOUT-vue-nodes-share-one-transform-container-written-outside-vue-reactivity).
- `getGraphRenderAnchor` is computed once per graph instance and cached for the graph's lifetime; it serves one-shot normalization passes and does not follow later node moves, so code that needs a live anchor must not use it.
- `useTransformSettling` listens for pointerup on `window`, so a release is caught even after the pointer leaves the canvas.
