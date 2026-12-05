# ADR-GRAPH-CANVAS-0094: Graph canvas input, viewport, host and overlays

Date: 2026-12-05

## Status

Accepted

## Context

The LiteGraph canvas, the Vue components that host it (`GraphCanvas`,
`GraphView`, `DomWidgets`), the canvas store and its adapters, and the canvas
drop and wheel handlers work around browser input quirks and bridge reactive
stores with non-reactive LiteGraph state. Their decisions were recovered from
code comments in the comment purge. Viewport sizing and DPR rules live in
ADR-CANVAS-VIEWPORT-0009, selection state in ADR-CANVAS-SELECTION-0028, and
the select-only interaction mode in ADR-CANVAS-INTERACTION-0035.

## Decision

### Input devices (`CanvasPointer`, `LGraphCanvas.bindEvents`)

- Trackpad detection relies on browser wheel behaviour: two-finger panning
  sends both `deltaX` and `deltaY`; pinch-to-zoom arrives as a wheel event with
  `ctrlKey` and a small `deltaY`. `trackpadMaxGap` blocks mode switches shortly
  after a flick, whose trailing wheel events are sparse but large.
- Middle-click `auxclick` is prevented so Linux PRIMARY-selection paste does
  not fire (issue #4464).
- `keyup` is bound on the document, not on the canvas.

### Drag bookkeeping (`_lastDragModifiers`, `handleLiveSelect`)

The latest drag modifiers are stored so auto-pan resolves the same item set as
pointer movement (Ctrl/Cmd-drag moves a group without its contents). Live
selection updates the drag rectangle itself, because `pointer.onDrag` can run
before `processMouseMove`.

### Viewport state (`DragAndScale`)

`state` is a plain object that can be proxied without side effects. Any camera
change cancels `animateToBounds`; the canvas advances the animation once per
frame before drawing.

### Geometry

- Node `pos` is not the top-left of the bounds: the title bar is drawn above
  `pos`. Snap guides and other bounds logic offset by the difference.
- `Rectangle` is a `Float64Array`; `pos` and `size` are subarray views on the
  same buffer, so writing them writes the rectangle. This holds for
  `LGraphGroup` too: code that normalizes a group writes through `pos` and
  `size` instead of replacing them.
- `LGraphGroup.recomputeInsideNodes()` selects nodes by the centre of their
  bounding box, not by `pos`, so group membership depends on node size as
  well as position.
- Fitting a group to its contents (`resizeTo`) does not clamp to
  `LGraphGroup.minWidth`; a group fitted to small contents may be narrower
  than the minimum. This is deliberate.

### Canvas store and adapters

- `promotionUtils` imports the canvas store, so the store cannot import it
  back. `promotionUtils` hands its promote function to the store through
  `providePromoteRecommendedWidgets` when it loads (see
  ADR-MODULES-ACCESSORS-0046).
- `LinkConnectorAdapter`s are cached in a `WeakMap` keyed by graph, one per
  graph, so rendering and interaction share one adapter's state.

### Wheel forwarding (`useCanvasInteractions`)

The browser reasons these gestures must not reach their default are recorded
in ADR-PLATFORM-FRONTEND-0100 (`isCanvasGestureWheel`).

- An element marked `data-capture-wheel` consumes wheel events only while it,
  or a descendant, has focus. Two-finger panning keeps working over unfocused
  inputs.
- Canvas gestures (ctrl+wheel pinch zoom, horizontal-dominant trackpad swipes)
  are forwarded even from a focused capture element.
- In standard navigation mode, `handleWheel` checks `isCanvasGestureWheel`
  again after `shouldForwardWheelEvent`, because `shouldForwardWheelEvent`
  also accepts unfocused vertical wheel, which must stay native in standard
  mode so the document or widget scrolls.

### Drops onto the canvas

- `useNodeDragToCanvas` tracks the position from `dragover`, because Firefox
  `dragend` can report stale coordinates and `drag` can fire with (0, 0)
  (Mozilla bug 1773886). A capture-phase pointerdown blocker stops LiteGraph's
  empty-canvas hit-test from deselecting a click-placed node.
- `altDropHint` keeps an in-memory count so a failed storage write cannot
  exceed the limit.
- The app drop handler syncs `graph_mouse` from the drop event because it only
  updates on mousemove; files dragged from another window would otherwise land
  at a stale position.
- Node drops go through `onDragDrop`, not LiteGraph's `onDropFile`, which
  fires once per file with the same file.
- When a dropped file carries both a workflow and parameters, the workflow
  wins.

### DOM widget overlay (`DomWidgets`, `DomWidget`)

- `lgCanvas.ds.offset`, `ds.scale` and `node.renderArea` are non-reactive.
  `DomWidgets.vue` compares the viewport with the last frame (`lastViewport`)
  and the first selected node and its `renderArea` with `lastSelected`, and
  assigns `widgetState.pos` a new array only when the viewport or selection
  changed or the widget's computed coordinates differ. An unchanged frame
  keeps the same array identity so downstream watchers do not rerun. Every
  consumer of DOM widget position goes through `widgetState.pos` identity.
- `DomWidget.vue` reruns positioning on visibility transitions (for example
  LOD low-quality flipping), because a hidden widget's state is not updated
  and must be repositioned against the current viewport when it reappears.
- `reportDomWidgetMountFailure` deduplicates reports by message and caps them
  per session: whatever breaks `appendChild` for one DOM widget usually breaks
  it for every DOM widget, and widgets remount on every visibility flip.

### Host watchers (`GraphCanvas`, `GraphView`)

- The execution progress watcher in `GraphCanvas` has no `deep: true`:
  `nodeLocationProgressStates` returns a new record on every progress event.
  It also depends on `currentGraph`, so stale progress bars clear when
  navigating back to the root graph.
- The Desktop task-completion watcher in `GraphView` has no `deep: true`:
  `queueStore.tasks` is a new array on every change and `TaskItemImpl`
  instances are replaced, never mutated.

## Consequences

- Input heuristics depend on current browser behaviour and need rechecking
  when browsers change wheel, pointer or drag events.
- Code that positions nodes must account for the title offset; group
  membership depends on node size.
- The canvas store does not import `promotionUtils`.
- Changes to wheel forwarding must keep the browser zoom and navigation
  regression tests in `useCanvasInteractions.test.ts` passing.
- Drops land at the cursor in every browser.
- The host watchers rely on their producers replacing rather than mutating;
  a producer that starts mutating in place breaks them silently.
