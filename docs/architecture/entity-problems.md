# Entity System Structural Problems

This document catalogs the structural problems in the current litegraph entity system. It provides the concrete "why" behind the ECS migration proposed in [ADR-ECS-0008](../adr/ECS-0008-entity-component-system.md). For the as-is relationship map, see [Entity Interactions](entity-interactions.md).

All file references are relative to `src/lib/litegraph/src/`.

## 1. God Objects

The three largest classes carry far too many responsibilities:

| Class          | Responsibilities                                                                                                             |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `LGraphCanvas` | Rendering, input handling, selection, link dragging, context menus, clipboard, undo/redo hooks, node layout triggers         |
| `LGraphNode`   | Domain model, connectivity, serialization, rendering (slots, widgets, badges, title), layout, execution, property management |
| `LGraph`       | Container management, serialization, canvas notification, subgraph lifecycle, execution ordering, link deduplication         |

A sampling of the concerns `LGraphNode` mixes:

| Concern       | Examples                                                                          |
| ------------- | --------------------------------------------------------------------------------- |
| Rendering     | `renderingColor`, `renderingBgColor`, `drawSlots()`, `drawWidgets()`, `measure()` |
| Serialization | `serialize()`, `configure()`                                                      |
| Connectivity  | `connect()`, `connectSlots()`, `disconnectInput()`, `disconnectOutput()`          |
| Execution     | `doExecute()`, `triggerSlot()`                                                    |
| Layout        | `arrange()`, `_arrangeWidgets()`, `computeSize()`                                 |
| State mgmt    | `setProperty()`, `onWidgetChanged()`, `graph.incrementVersion()`                  |

## 2. Circular Dependencies

**LGraph ↔ Subgraph**: `Subgraph` extends `LGraph`, but `LGraph` creates and manages `Subgraph` instances. This forces:

- A barrel export in `litegraph.ts` that re-exports many modules with **order-dependent imports**
- An explicit comment in `litegraph.ts`: _"Must remain above LiteGraphGlobal (circular dependency due to abstract factory behaviour in 'configure')"_
- Test files must use the barrel import (`import { LGraph, Subgraph } from '.../litegraph'`) rather than direct imports, or they break

The `Subgraph` class is defined inside `LGraph.ts` rather than in its own file — a symptom of the circular dependency being unresolvable with the current class hierarchy.

## 3. Mixed Concerns

### Rendering in Domain Objects

`LGraphNode.measure()` accepts a `CanvasRenderingContext2D` parameter and sets `ctx.font` — a rendering operation embedded in what should be a domain model:

```
measure(out: Rect, ctx?: CanvasRenderingContext2D): void {
  ...
  if (ctx) ctx.font = this.innerFontStyle
```

### State Mutation During Render

`LGraphCanvas.drawNode()` mutates node state as a side effect of rendering:

- `node._setConcreteSlots()` — rebuilds slot arrays
- `node.arrange()` — recalculates widget layout
- The same mutations are repeated for a second code path

This means the render pass is not idempotent — drawing a node changes its state.

### Store Dependencies in Domain Objects

`BaseWidget` imports a Pinia store at the module level:

- `useWidgetValueStore` — widget state delegation via `setNodeId()`

Similarly, `LGraph` imports `useWidgetValueStore`. Domain objects should not have direct dependencies on UI framework stores.

### Serialization Interleaved with Container Logic

`LGraph.configure()` mixes deserialization, event dispatch, store clearing, and container state setup in a single method. A change to serialization format risks breaking container lifecycle, and vice versa.

## 4. Inconsistent ID Systems

### Magic Numbers

```ts
export const SUBGRAPH_INPUT_ID = toNodeId(-10)
export const SUBGRAPH_OUTPUT_ID = toNodeId(-20)
```

Negative sentinel values in the ID space. Links check `origin_id === SUBGRAPH_INPUT_ID` to determine if they cross a subgraph boundary — a special case baked into the general-purpose `LLink` class.

### No Independent Widget or Slot IDs

**Widgets** are identified by `name + parent node`. Code searches by name in multiple places:

- `this.inputs.find((i) => i.widget?.name === w.name)`
- `slot.widget.name === widget.name`
- `this.widgets?.find((w) => w.name === slot.widget.name)`

If a widget is renamed, all these lookups silently break.

**Slots** are identified by their array index on the parent node. The serialized link format (`SerialisedLLinkArray`) stores slot indices:

```ts
type SerialisedLLinkArray = [
  id,
  origin_id,
  origin_slot,
  target_id,
  target_slot,
  type
]
```

If slots are reordered (e.g., by an extension adding a slot), all links referencing that node become stale.

## 5. Law of Demeter Violations

Entities routinely reach through their container to access internal state and sibling entities.

### Nodes Reaching Through the Graph

Nodes reach through the graph to access sibling nodes' slots:

- `this.graph.getNodeById(link.origin_id)` → read origin's outputs
- `this.graph.getNodeById(link.target_id)` → read target's inputs
- `node.inputs[link_info.target_slot]` (accessing a sibling's slot by index)

### Canvas Reaching Through Nodes

The canvas reaches through nodes to their container:

- `node.graph.remove(node)` — canvas deletes a node by reaching through the node to its graph

## 6. Scattered Side Effects

### Module-Scope Store Access

Domain objects call Pinia composables at the module level or in methods, creating implicit dependencies on the Vue runtime:

- `LLink.ts` — imports the `layoutStore` singleton at module scope; `useLinkStore()` is called inside methods and helpers (needs an active Pinia, but not eagerly at import time)
- `Reroute.ts` — `useRerouteStore()` called inside methods for derived membership
- `BaseWidget.ts` — imports `useWidgetValueStore`

These make the domain objects untestable without a Vue app context.

### Reroute Membership Dual-Writes (solved)

`Reroute.linkIds` / `floatingLinkIds` were hand-maintained `Set`s written from
~10 scattered call sites (connect, disconnect, paste, configure, subgraph
pack/unpack, ...), with `Reroute.validateLinks()` repairing the inevitable
drift on load. Membership is now derived from the links' own `parentId`
chains via `rerouteStore` — the accessors are read-only, the write sites and
`validateLinks` are deleted, and orphaned reroutes are pruned by the derived
`totalLinks === 0` instead of set-repair. See
[reroute-chain-store.md](reroute-chain-store.md) (Decision 1).

### Change Notification Sprawl

`beforeChange()` and `afterChange()` (undo/redo checkpoints) are called from
many locations in `LGraphCanvas` alone. These calls are grouping brackets:
misplaced or missing pairs can split one logical operation across multiple undo
entries, while unmatched extra calls can delay checkpoint emission until the
nesting counter returns to zero.

## 7. Render-Time Mutations

The render pass is not pure — it mutates state as a side effect:

| Location                  | Mutation                                                            |
| ------------------------- | ------------------------------------------------------------------- |
| `LGraphCanvas.drawNode()` | `node._setConcreteSlots()` — rebuilds concrete slot arrays          |
| `LGraphCanvas.drawNode()` | `node.arrange()` — recalculates widget positions and sizes          |
| Link rendering            | Caches `_pos` center point and `_centreAngle` on the LLink instance |

This means:

- Rendering order matters (later nodes see side effects from earlier nodes)
- Performance profiling conflates render cost with layout cost
- Concurrent or partial renders would produce inconsistent state

## How ECS Addresses These Problems

| Problem                | ECS Solution                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------------- |
| God objects            | Data split into small, focused components in dedicated stores; behavior lives in systems    |
| Circular dependencies  | Entities are addressed by string keys; components have no inheritance hierarchy             |
| Mixed concerns         | Each system handles exactly one concern (render, serialize, execute)                        |
| Inconsistent IDs       | Branded string keys per store (for example `WidgetId`) for cross-kind safety                |
| Demeter violations     | Systems query the relevant store directly; no entity-to-entity references                   |
| Scattered side effects | Version tracking becomes a system responsibility; mutations flow through store command APIs |
| Render-time mutations  | Render system reads components without writing; layout system runs separately               |
