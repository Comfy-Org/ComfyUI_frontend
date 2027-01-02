# ADR-GRAPH-LAYOUT-vue-nodes-share-one-transform-container-written-outside-vue-reactivity: Vue nodes share one transform container written outside Vue reactivity

Date: 2026-12-05

## Status

Accepted

## Decision

Vue nodes render as DOM over the LiteGraph canvas and must line up with it at
every zoom and pan. All Vue nodes sit in one container (`TransformPane`,
`useTransformState`) whose CSS transform mirrors LiteGraph's `ds.offset` and
`ds.scale`; each node keeps a plain absolute position in canvas coordinates.
The container uses `scale3d(...) translate3d(...)` with origin `0 0`, which,
because CSS applies transforms right to left, matches LiteGraph's
`ctx.scale(scale); ctx.translate(offset)`: `screen = (canvas + offset) * scale`.

The transform and its `will-change` class change on every frame of a zoom or
pan, so `TransformPane` writes them straight to the element through
`useCompositedTransform` instead of binding them in the template. A template
binding would make Vue diff the pane vnode and every node slot on each frame.

## Considered Options

- Per-node screen-space transforms: every camera change costs work
  proportional to node count.
- Reactive template binding of the container transform: one vnode diff of the
  pane and all node slots per frame.

## Consequences

A camera update costs the same at any node count. Per-frame transform values
must not be moved back into reactive template bindings, and anything that
positions Vue nodes must use canvas coordinates inside the container rather
than screen coordinates.
