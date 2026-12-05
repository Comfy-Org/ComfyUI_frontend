# ADR-CRDT-LAYOUT-0121: Layout Store Keys, Versions, Ordering, and Group Geometry

Date: 2026-12-05

## Status

Accepted

## Context

`LayoutStoreImpl` and the layout operation types rely on invariants about how keys are built, what each version counter means, and which geometry the store owns. Layout tests also recorded ordering constraints between graph mutation and the layout store. These records were moved out of code comments when the repository adopted a no-comments policy. ADR-CRDT-LAYOUT-0003 and ADR-CRDT-LAYOUT-0046 set the wider design.

## Decision

### Layout store keys, versions, and ownership

#### Keys

Scoped layout keys are `<graphId>:<localId>`. A graph id is a UUID, which never contains `:`, so `parseLayoutKey` splits on the first `:`. Yjs returns its map keys as plain strings; `toScopedLayoutKey` brands them back on entry.

#### Version counters

- `layoutVersion` changes when the Yjs node, link, and reroute maps change. Link and reroute geometry live in plain Maps that change without bumping it, so anything that derives geometry keyed on it must read that geometry from this store. It is a per-peer counter, not a CRDT document version, and cannot be compared across peers.
- `nodeGeometryVersion` changes only when a node is added or removed or its position, size, or bounds is written. `setNodeZIndex` runs on every widget pointerdown, so geometry-derived consumers key on this counter rather than `layoutVersion`. It comes from `observeDeep`, so it also covers nested field writes and remote updates applied through `applyUpdate`.
- Version bumps and node-ref triggers happen in the Yjs observers, not in `finalizeOperation`, so local and remote updates follow the same path.
- `nodeCount` reads `ynodes.size`. Callers that need only a count use it instead of `getAllNodes()`, which rebuilds the whole layout map.

#### Projection and actors

- `projectReroute` rebuilds a reroute's spatial-index entry from the current map state, not from the event action, so replayed and remote updates reach the same projection.
- `withActor` stamps actor-less operations synchronously at apply time, so deferred change delivery still carries the scoped actor on `change.operation.actor`.

#### Ownership

- Derived slot anchors belong to the rendering node. `clearGraph` leaves them alone.
- Reroute layouts outlive active-graph switches; `clearViewGeometry` does not drop them.
- Link geometry is removed per link by `LLink.disconnect`, so `deleteNode` does not clean it up.
- Z order comes from the store's own counter (`allocateZIndex`), not from a node's position in `LGraph._nodes`.
- `resetForTests` drops everything, including entries production removes through `detachGraphLayouts`. It is for tests only and desyncs the store if a graph is attached.
- `readNodePosition` returns a read-only view; writes to it are not committed.
- `queryLinkSegmentAtPoint` takes the canvas DPR so its hit test agrees with `processMouseDown`'s `isPointInStroke` fallback.
- `SetGroupBoundsOperation` carries position and size together as one rectangle, so the two are never written apart.

### Snapshot ordering and group geometry

#### Paste-time `createNode` layout snapshot

Bulk-add paths (paste, insert workflow) call `graph.add(node)` before `node.configure(info)` sets the real position. `graph.add()` synchronously fires `attachNodeLayout`, which snapshots `node._pos` into a `createNode` layout operation. That snapshot must carry the pasted position, not the constructor default `[10, 10]`. Anything that mints wire operations from the layout change feed, such as the agent CRDT layout-mint port, would otherwise record the wrong position permanently even though the canvas shows the right one.

#### Group membership by centre point

`LGraphGroup.recomputeInsideNodes()` selects nodes by the centre of their bounding box, not by `pos`.

#### Fit-to-contents does not clamp

Fitting a group to its contents may produce a width below `LGraphGroup.minWidth`. That is deliberate.

## Consequences

- New geometry consumers must pick the right version counter. Any new store-owned map must state whether graph clears and view clears drop it.
- Layout operations emitted during paste are correct for collaborative replay.
- Group membership depends on node size as well as position.
