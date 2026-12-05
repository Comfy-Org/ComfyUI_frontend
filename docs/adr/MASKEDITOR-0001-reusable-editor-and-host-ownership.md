# ADR-MASKEDITOR-0001: Reusable editor and host ownership

Date: 2026-11-10

## Status

Accepted

## Context

The drawing engine already supports both the mask editor and painter.
Image composition and editor controls still depend on application modules
despite needing no node identity or backend transport.

## Decision

The existing mask-editor package owns image processing and reusable editor
presentation alongside its drawing engine. Dedicated UI entry points keep
painter imports separate from controls, translations, and theme integration.
The package remains browser-, Vue-, and Pinia-dependent, with one editor
per Pinia scope. The host supplies translations and theme styles.

The application owns node and widget mutations, backend references,
uploads, filename policy, persistent settings, and dialog lifetime.
The editor receives decoded images and brush-adjustment options. It reports
readiness and initialization failures, and its toolbar requests save and
cancel through events.

Masked PNG output must retain straight RGB values beneath transparent
pixels. Encoding the canvas bitmap would lose those values through alpha
premultiplication. Pixel composition therefore returns its encoded blob
alongside the canvas, before the application attaches backend references.

Clipspace remains shared extension-runtime compatibility code. Painter's
widget-scoped region history remains distinct from editor layer history.

### Clipspace entry point (added 2026-12-05)

Recovered from code comments in the comment purge.

`openMaskEditorFromClipspace` runs when `ComfyApp.open_maskeditor()` is
called with no arguments and opens the editor on
`ComfyApp.clipspace_return_node`. The core UI does not use it; it exists for
custom node extensions that call the legacy entry point. Removing or renaming
`open_maskeditor` or the clipspace path breaks extensions and needs migration
guidance.

### GPU and input constraints (added 2026-12-05)

The editor draws with WebGPU through TypeGPU and runs inside a Reka dialog.
Moving it to another dialog or GPU wrapper must re-check these constraints.

- Pixel data sent to `device.queue.writeTexture` (`GPUCompatibleArray`) must
  be backed by `ArrayBuffer`; the WebGPU specification rejects
  `SharedArrayBuffer`.
- The GPU device belongs to the TypeGPU root; `useGPUResources.destroy`
  destroys the root and never the device directly.
- Strokes use the centripetal Catmull-Rom variant (alpha 0.5,
  `catmullRomSpline`), which avoids the loops and overshoots of the uniform
  variant.
- `useKeyboard` registers `keydown` in the capture phase and `keyup` in the
  bubble phase. The editor root stops keydown propagation and the dialog's
  focus trap keeps focus on an in-editor input, so a bubble-phase listener
  would never see undo, redo or the space-pan key.

## Alternatives

A separate editor UI package would isolate installation dependencies, but
the existing private package already requires Vue and Pinia. Dedicated
subpaths provide the import separation needed by current consumers.

Moving the application adapters into the package would introduce reverse
dependencies on node, transport, storage, and dialog contracts.
Keeping all presentation in the application would leave reusable editor
lifecycle behavior split between owners.

## Consequences

The package can build declarations and test its controls independently of
application aliases. Application tests retain upload and dialog contracts.
This decision does not add concurrent editor support or change save-failure
transaction semantics.
