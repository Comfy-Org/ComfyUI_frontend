# Canvas renderer runtime (shared technical module) notes

Constraints that code in the `canvas-renderer` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Canvas store and adapters

- `canvasStore` does not import `promotionUtils`, because `promotionUtils` imports the store; `promotionUtils` hands its promote function to the store through `providePromoteRecommendedWidgets` when it loads (see ADR-MODULES-ACCESSORS-late-bound-accessors-break-import-cycles).
- `canvasStore` binds its `node:before-removed` selection listener to the on-screen graph only, because selection only ever holds items from that graph.
- `linkConnectorAdapter` caches one `LinkConnectorAdapter` per graph in a `WeakMap`, so rendering and interaction share one adapter's state.

## Path renderer

- The path renderer's `RenderContext.animation.time` is in seconds; the flow animation places its circles at `(time + i * 0.2) % 1` along the path.

## Legacy node drawing

- `LGraphNode._widgetSlotsDirty` marks nodes whose widget-input slot positions need `arrange()`, so `drawConnections` re-arranges only those nodes instead of every node each frame.
- `LGraphNode._collapsed_width` is a measured output: `LGraphNode.measure` writes it from `updateArea` each frame while the node is collapsed, so it is not a layout input.
- `SubgraphIONodeBase.roundedRadius` is 14 to match `NODE_SLOT_HEIGHT * 0.7`, so the corners and slot inset line up with the slots.
- `DrawWidgetOptions.showText` is false when the node is drawn in low quality.

## Viewport sizing

- Setting a canvas's size discards its bitmap, so `applyLogicalCanvasStyle` reports whether it resized and a caller that skips work when nothing resized must still repaint when it did.

## Wheel forwarding (`useCanvasInteractions`)

- An element marked `data-capture-wheel` consumes wheel events only while it, or a descendant, has focus, so two-finger panning keeps working over unfocused inputs.
- Canvas gestures (ctrl+wheel pinch zoom, horizontal-dominant trackpad swipes) are forwarded to the canvas even from a focused capture element (browser rationale: `isCanvasGestureWheel`).
- In standard navigation mode `handleWheel` checks `isCanvasGestureWheel` again after `shouldForwardWheelEvent`, because `shouldForwardWheelEvent` also accepts unfocused vertical wheel, which must stay native so the document or widget scrolls.
- Changes to wheel forwarding keep the browser zoom and navigation regression tests in `useCanvasInteractions.test.ts` passing.
