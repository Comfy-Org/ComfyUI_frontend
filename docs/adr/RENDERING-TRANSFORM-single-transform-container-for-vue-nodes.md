# ADR-RENDERING-TRANSFORM-single-transform-container-for-vue-nodes: Single transform container for Vue nodes

Date: 2026-12-05

## Status

Accepted

## Context

Vue nodes render as DOM over the LiteGraph canvas and must line up with it at every zoom and pan. The transform code explained its approach in code comments. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Transform container (`useTransformState`)

All Vue nodes sit in one container whose CSS transform mirrors LiteGraph's `ds.offset` and `ds.scale`. Nodes use plain absolute positions. A transform update costs the same at any node count. The container uses `scale3d(...) translate3d(...)` with origin `0 0`. CSS applies transforms right to left, so this matches LiteGraph's `ctx.scale(scale); ctx.translate(offset)`, giving `screen = (canvas + offset) * scale`. The 3D functions keep the transform smooth with many nodes.

### `TransformPane` writes the DOM directly

The transform and `will-change` class change on every frame of a zoom or pan. They are written straight to the element through `useCompositedTransform`, not bound in the template, because a template binding would make Vue diff the pane vnode and every node slot on each frame.

### `useCompositedTransform`

The element's transform is mirrored in a paused animation so the browser updates the compositor directly instead of recompositing the page on each change.

### `getGraphRenderAnchor`

The anchor is computed once per graph instance and cached for the graph's lifetime. It is for one-shot normalization passes and does not follow later node moves.

### `useTransformSettling`

The pointerup listener is on `window`, so a release is caught even after the pointer leaves the canvas.

## Consequences

Per-frame transform values must not go through reactive template bindings. Code that needs a live anchor must not use `getGraphRenderAnchor`.
