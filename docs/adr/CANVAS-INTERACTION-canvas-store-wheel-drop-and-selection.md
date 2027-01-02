# ADR-CANVAS-INTERACTION-canvas-store-wheel-drop-and-selection: Canvas Store, Wheel Forwarding, Drop, and Selection Rules

Date: 2026-12-05

## Status

Accepted

## Context

The canvas store, the canvas viewport helpers, the link connector adapter, the wheel forwarding in `useCanvasInteractions`, and canvas drop, drag and selection handling work around browser and LiteGraph behaviour. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Canvas store, viewport, and wheel forwarding

#### `providePromoteRecommendedWidgets` (canvasStore)

`promotionUtils` imports the canvas store, so the store cannot import it back. `promotionUtils` hands its promote function to the store through `providePromoteRecommendedWidgets` when it loads (see ADR-MODULES-ACCESSORS-late-bound-accessors-break-import-cycles).

#### Selection removal listener (canvasStore)

The `node:before-removed` listener is bound to the on-screen graph only. Selection only ever holds items from that graph, so removals in other graphs cannot affect it.

#### `applyLogicalCanvasStyle` and DPR (canvasViewport)

Setting a canvas's size discards its bitmap. The function reports whether it did, and a caller that skips work when nothing resized must still repaint when it did. The device pixel ratio is clamped to at least 1: values below 1 are valid browser inputs, but using them makes the canvas blurry.

#### One `LinkConnectorAdapter` per graph

Adapters are cached in a `WeakMap` keyed by graph, so rendering and interaction share one adapter's state.

#### Wheel forwarding (`useCanvasInteractions`)

- An element marked `data-capture-wheel` consumes wheel events only while it, or a descendant, has focus. Two-finger panning keeps working over unfocused inputs.
- Canvas gestures (ctrl+wheel pinch zoom, horizontal-dominant trackpad swipes) are forwarded even from a focused capture element. Otherwise the browser applies page zoom or back/forward navigation.
- In standard navigation mode, `handleWheel` checks `isCanvasGestureWheel` again after `shouldForwardWheelEvent`. The second check is needed: `shouldForwardWheelEvent` also accepts unfocused vertical wheel, which must stay native in standard mode so the document or widget scrolls.

### Drop, drag and selection

- The `selectOnly` delete guard lives at the call site, not in litegraph, so the vendored library stays untouched; every new editing path must opt in.
- `useNodeDragToCanvas` tracks the position from `dragover`, because Firefox `dragend` can report stale coordinates and `drag` can fire with (0, 0) (Mozilla bug 1773886). A capture-phase pointerdown blocker stops LiteGraph's empty-canvas hit-test from deselecting a click-placed node.
- `selectionStore` item `selected` accessors run per item per frame, so they memoize the store per active pinia and read state directly, bypassing the action wrapper.
- `altDropHint` keeps an in-memory count so a failed storage write cannot exceed the limit.
- The app drop handler syncs `graph_mouse` from the drop event because it only updates on mousemove; files dragged from another window would otherwise land at a stale position. Node drops go through `onDragDrop`, not LiteGraph's `onDropFile`, which fires once per file with the same file. When a file carries both a workflow and parameters, the workflow wins.

## Consequences

- The store does not import `promotionUtils`. Callers of `applyLogicalCanvasStyle` must handle the repaint flag. Changes to wheel forwarding must keep the browser zoom and navigation regression tests in `useCanvasInteractions.test.ts` passing.
- Drops land at the cursor in every browser and selection stays fast; new editing paths must check `selectOnly`.
