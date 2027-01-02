# Mask editor notes

Constraints that code in the `mask-editor` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Extension entry point

- `openMaskEditorFromClipspace` runs when `ComfyApp.open_maskeditor()` is called with no arguments, and it opens the editor on `ComfyApp.clipspace_return_node`. The core UI does not use it; it exists for custom node extensions that call the legacy entry point. Removing or renaming `open_maskeditor` or the clipspace path breaks those extensions and needs migration guidance.

## GPU and input

- Pixel data passed to `device.queue.writeTexture` (`GPUCompatibleArray`) must be backed by an `ArrayBuffer`, because the WebGPU specification rejects `SharedArrayBuffer`.
- The GPU brush `brushShape` is a u32 code, 0 for a circle and 1 for a square, typed as a plain number because callers derive it from the store's `BrushShape` enum.
- A GPU `StrokePoint`'s `pos` is the brush centre, `size` the brush radius, and `pressure` runs from 0.0 to 1.0.
- The GPU device belongs to the TypeGPU root. `useGPUResources.destroy` destroys the root and never destroys the device directly.
- `catmullRomSpline` uses the centripetal Catmull-Rom variant (alpha 0.5), which avoids the loops and overshoots of the uniform variant.
- `useKeyboard` registers `keydown` in the capture phase and `keyup` in the bubble phase. The editor root stops keydown propagation, and the Reka dialog's focus trap keeps focus on an input inside the editor, so a bubble-phase keydown listener would never see undo, redo or the space-pan key. Moving the editor to another dialog must re-check this.
