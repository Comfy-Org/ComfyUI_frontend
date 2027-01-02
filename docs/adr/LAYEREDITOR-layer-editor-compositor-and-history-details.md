# ADR-LAYEREDITOR-layer-editor-compositor-and-history-details: Layer editor compositor and history details

Date: 2026-12-05

## Status

Accepted

## Context

These records were moved out of code comments when the repository adopted a no-comments policy. See ADR-LAYEREDITOR-optional-vue-session for the editor's overall design.

## Decision

### WebGL2 context lookup (`webglCompositor`)

`getContext('webgl2')` is called separately for `OffscreenCanvas` and `HTMLCanvasElement`. Through the union type, TypeScript 6 resolves the generic string overload and loses the `WebGL2RenderingContext` return type.

### Merged history entries (`history`)

A merged edit shares the dirty step of the first commit it merged into, so merging does not bump the dirty counter.

## Consequences

Collapsing the two `getContext` calls requires re-checking the inferred type. Dirty-state tracking assumes merged edits never advance the step.
