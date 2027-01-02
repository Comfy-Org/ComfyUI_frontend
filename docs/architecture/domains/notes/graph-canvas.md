# Graph canvas notes

Constraints that code in the `graph-canvas` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Text selection

- `collapseTextSelectionOutside` (`eventHelpers.ts`) collapses a text selection on a primary-button canvas pointerdown on an element (other buttons leave it), unless every range is inside the container, because the canvas calls `preventDefault()` on pointerdown, which stops the browser from collapsing it; without this a copy or paste after a graph click would not reach the graph.

## Badges and emphasis

- `nodeBadges` instantiates its source stores before creating the computed, because a store's first instantiation mutates `pinia.state` and would invalidate the computed; new badge sources are instantiated outside the badge computed.
- Badge draw rows (`badgeDrawObjects`) are rebuilt only when the rows array identity changes, so a badge rows provider returns a new array on every change and the same array otherwise.
- Badge rows (`registerBadgeRowsProvider`) and node emphasis (`registerNodeEmphasisQuery`) reach litegraph through registered providers with a default that works without the app, so litegraph never imports the badge store, pricing or DOM code. With no emphasis query installed, only selected nodes are emphasised.

## Input devices

- `CanvasPointer` detects trackpads from browser wheel behaviour: two-finger panning sends both `deltaX` and `deltaY`, and pinch-to-zoom arrives as a wheel event with `ctrlKey` and a small `deltaY`.
- `CanvasPointer.trackpadMaxGap` blocks device-mode switches shortly after a flick, whose trailing wheel events are sparse but large.
- `LGraphCanvas.bindEvents` prevents middle-click `auxclick` so Linux PRIMARY-selection paste does not fire (issue #4464).
- `LGraphCanvas.bindEvents` binds `keyup` on the document of the canvas's own window (`getCanvasWindow()`), so a canvas moved into a popup keeps key-up events.
- `CanvasPointer` wheel-device detection compares `performance.now()` timestamps and schedules no per-event timer; its only timer is the single pending Linux buffer timeout (`maxHighResBufferTime`, 10 ms).
- `adjustMouseEvent` writes `deltaX` and `deltaY` only when they are missing, because on a `WheelEvent` they are read-only and assigning them throws, which breaks zoom.
- `InputIndicators` is a devtools-only overlay for recording feature videos: construct it from the console (`LiteGraph.InputIndicators`) and call `dispose()` to remove it.
- The canvas store's `isReadOnly` mirrors LiteGraph's `read_only`, which LiteGraph also turns on while the space key is held to pan; Vue nodes stop handling pointer events (`shouldHandleNodePointerEvents`) for that time so the drag reaches the canvas.
- `resolvePointerTarget` uses `document.elementFromPoint` and falls back to `event.target` when it returns null, because touch pointers have implicit pointer capture and `event.target` stays on the element where the touch began.

## Drag and live selection

- `LGraphCanvas._lastDragModifiers` stores the latest drag modifiers so auto-pan resolves the same item set as pointer movement (Ctrl/Cmd-drag moves a group without its contents).
- `handleLiveSelect` updates the drag rectangle itself, because `pointer.onDrag` can run before `processMouseMove`.
- `_startDraggingItems` sets `CanvasPointer.finally` to end the drag and close the undo transaction; its callers must not set their own.

## Viewport

- `DragAndScale.state` is a plain object so it can be proxied without side effects.
- Any camera change cancels `DragAndScale.animateToBounds`; the canvas advances the animation once per frame before drawing.
- `updateLowQualityThreshold` divides the low-quality zoom threshold by `sqrt(dpr)`, because a higher device pixel ratio improves readability less than linearly (about 40% at 2, 70% at 3).

## Context menu compatibility

- `contextMenuFilter` wraps `LiteGraph.ContextMenu` in a Proxy that stays callable, because custom nodes call `orig.call(this, ...)` on the original constructor.

## Legacy and interim APIs

- `LGraphCanvas.drawNodeWidgets` is deprecated in favour of `LGraphNode.drawWidgets`, but extensions override it, so it stays and `drawNode` still calls it.
- `connect-new-default-node` is an interim cancellable canvas event: cancelling it keeps `createDefaultNodeForSlot` from connecting links to the new node (litegraph.js#946).
- `LGraphCanvasState.selectionChanged` is no longer updated; read selection from the selection store.

## Slot layout

- Nodes of unregistered types load inputs but no widgets, so `_measureSlots` lays out widget-input slots as normal slots when `node.widgets` is empty.

## Paint layers

- `LGraphCanvas` paints two layers: `bgcanvas` holds the grid background, groups, and links unless `graph.config.links_ontop` is set; the front canvas holds nodes. A change to links or groups must set `dirty_bgcanvas`, for example with `setDirty(false, true)`.
- Link culling tests the box around a link's endpoints and reroute positions against the visible area plus a 20 px margin; a long link's bezier can bulge outside that box, so a link whose box is off-screen is not drawn even when part of its curve would be visible.
- `drawTextInArea` draws truncated text left-aligned whatever `align` is, with the ellipsis right-aligned, so the text does not jitter while the area is resized.
