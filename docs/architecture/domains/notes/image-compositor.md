# Image compositor notes

Constraints that code in the `image-compositor` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Layer editor engine

- `webglCompositor` calls `getContext('webgl2')` separately for `OffscreenCanvas` and `HTMLCanvasElement`. Through the union type, TypeScript 6 picks the generic string overload and loses the `WebGL2RenderingContext` return type, so merging the two calls requires re-checking the inferred type.
- In `history`, a merged edit shares the dirty step of the first commit it was merged into, so merging never bumps the dirty counter. Dirty-state tracking depends on merged edits never advancing the step.
