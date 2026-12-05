# ADR-NODE-WIDGETS-0098: Widget compatibility and browser constraints

Date: 2026-12-05

## Status

Accepted

## Context

Canvas widgets in litegraph must accept values, options and patterns from
saved workflows and extensions. Vue node widgets are shaped by browser
behaviour, by Reka UI, and by backend formulas they must match. These
decisions were recovered from code comments in the comment purge.

## Decision

### Legacy canvas widgets

#### Suppressed rows and promoted hosts

The row rule for connection-suppressed widgets is recorded in
ADR-ECS-WIDGETS-0023. A promoted host widget has its own visibility, so
suppressing an interior widget fed by the subgraph boundary leaves the host
visible.

#### Options shim (`unwrapOptionsShim`, `installOptionsShim`, `hidden` setter)

Extensions assign a widget's options facade back to itself, so the shim proxy
is unwrapped to avoid `_rawOptions` aliasing a proxy and recursing. Widget
adoption copies property descriptors, so the adopter rebinds the shim to
itself. Hidden writes made while the widget type forces hiding (for example
`converted-widget`) are not stored, so restoring the type recovers the
registration-time state.

#### Naming and values

- The draw method is `drawWidget` because custom widgets already define
  `draw`.
- `step` is scaled by 10 in legacy definitions, so a non-zero `step2` wins; a
  missing or zero `step2` falls back to `step` times 0.1, using 10 when `step`
  is missing or zero (`getWidgetStep`).
- Numeric values are coerced at render time so a bad persisted or extension
  value cannot throw inside the render loop (`coerceNumericWidgetValue`).
- `proveWidgetForm` must receive the array core produced before the extension
  hook ran; the final array makes the identity check meaningless.

#### Browser pickers (`ColorWidget`, `ComboWidget`)

One shared colour input is reused because browsers fire no event when the
picker is cancelled, so per-use inputs would leak. The picker opens on the
next animation frame so Chrome positions it at the pointer; Firefox on Windows
always opens it top-left. Combo menus add items with `addItem` so duplicate
file names stay distinct.

### Vue node widgets

#### Image preview drawing (`useImagePreviewWidget`)

On Chrome with GPU acceleration and a high DPR, `drawImage(canvas)` and
`drawImage(img)` in the same synchronous drawing pass cause severe slowdowns
(FPS of 2 to 10, memory spikes near 18 GB). Image draws are deferred with
`queueMicrotask`, which moves them out of that pass to the next microtask
checkpoint without starting a separate task. `requestAnimationFrame` was
rejected: it moves the draw to the next frame and the image flickers.

#### Recorded audio (`WidgetRecordAudio`)

A recording gets its own blob URL, separate from the recorder's `recordedURL`,
which is revoked on re-record or unmount. That URL is set on the litegraph
`audioUI` DOM widget element, because `serializeValue` in `uploadAudio.ts`
reads `element.src`, fetches the blob, and uploads it at serialization time.

#### Resolution preview (`WidgetResolutionPreview`)

The preview reproduces `ResolutionSelector.execute` in
`comfy_extras/nodes_resolution.py` (Comfy-Org/ComfyUI#16013). Rounding uses
half-to-even like Python's `round()`; `Math.round` rounds ties up and would
disagree with the backend.

#### Combo widgets (`useComboWidget`, `WidgetSelectDefault`)

- Cloud asset widgets take their default from the user's cloud assets (spec
  default if present there, else the first asset), not from the server combo
  options. Server options list local files that may be missing from the cloud
  library and cause missing-model errors on undo or reload.
- A combo whose options have not loaded (`options: {}` with no `values`) does
  not mark its value invalid, so a value that will be valid does not flash the
  invalid ring.

#### Dropdown behaviour

- `FormDropdownInput.showPicker` must run synchronously inside a
  user-initiated handler to satisfy transient activation. It falls back to
  `click()` where `showPicker` is missing (Chrome < 99, Firefox < 101,
  Safari < 16).
- The dropdown menu does not `preventDefault` horizontal-dominant wheel
  events. Slow trackpad vertical scrolls include small horizontal jitter;
  cancelling them stopped native scrolling and left `VirtualGrid` rows blank.
  Horizontal swipe navigation is already blocked by `overscroll-behavior:
  none` on `html, body`.
- `useRestoreFocusOnViewportPointer` keeps the search input focused while the
  dropdown viewport is pressed, because Reka treats native scrollbar presses
  as focus-outside. The guard clears on a zero-delay timer and on `pointerup`
  and `pointercancel`, so a missing pointerup cannot block later outside
  clicks.

#### Promoted multiline textarea (`createPromotedMultilineWidget`)

`SubgraphNode.widgets` is a projected getter, so the promoted textarea is
registered directly with the DOM widget store as a host-owned widget.

## Consequences

- The options shim can be removed only with the legacy visibility options.
- Removing the image microtask deferral requires re-testing on high-DPR Chrome
  with GPU acceleration.
- The resolution preview must change together with the backend formula.
- Audio serialization stays tied to the DOM element until `uploadAudio.ts`
  reads the value another way.
