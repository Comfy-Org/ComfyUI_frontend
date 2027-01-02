# ADR-MASKEDITOR-clipspace-entry-gpu-and-input-constraints: Mask Editor Clipspace Entry, GPU, and Input Constraints

Date: 2026-12-05

## Status

Accepted

## Context

The mask editor draws with WebGPU through TypeGPU and runs inside a Reka dialog. Its extension also keeps an entry point that the core UI does not use. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Clipspace entry point for extensions

`openMaskEditorFromClipspace` runs when `ComfyApp.open_maskeditor()` is called with no arguments. It opens the editor on `ComfyApp.clipspace_return_node`. It exists for custom node extensions that call the legacy entry point.

### GPU and input constraints

#### Texture upload buffers (`GPUCompatibleArray`)

Pixel data sent to `device.queue.writeTexture` must be backed by `ArrayBuffer`; the WebGPU specification rejects `SharedArrayBuffer`.

#### Device ownership (`useGPUResources.destroy`)

The GPU device belongs to the TypeGPU root; resource teardown destroys the root and never the device directly.

#### Stroke smoothing (`catmullRomSpline`)

Strokes use the centripetal Catmull-Rom variant (alpha 0.5), which avoids the loops and overshoots of the uniform variant.

#### Keyboard capture (`useKeyboard`)

The `keydown` listener registers in the capture phase; `keyup` registers in the bubble phase. The editor root stops keydown propagation and the dialog's focus trap keeps focus on an in-editor input, so a bubble-phase listener would never see undo, redo or the space-pan key.

## Consequences

- Removing or renaming `open_maskeditor` or the clipspace path breaks extensions and needs migration guidance.
- Moving the editor to another dialog or GPU wrapper must re-check these constraints.
