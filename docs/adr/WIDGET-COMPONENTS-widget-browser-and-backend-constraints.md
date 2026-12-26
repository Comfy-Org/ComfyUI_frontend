# ADR-WIDGET-COMPONENTS-widget-browser-and-backend-constraints: Widget browser and backend constraints

Date: 2026-12-05

## Status

Accepted

## Context

Several Vue node widgets are shaped by browser behavior, by Reka UI, or by backend formulas they must match. These constraints were recorded in code comments. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Image preview drawing (`useImagePreviewWidget`)

On Chrome with GPU acceleration and a high DPR, `drawImage(canvas)` and `drawImage(img)` in the same synchronous drawing pass cause severe slowdowns (FPS of 2 to 10, memory spikes near 18 GB). Image draws are deferred with `queueMicrotask`, which moves them out of that pass to the next microtask checkpoint; it does not start a separate task. `requestAnimationFrame` was tried and rejected: it moves the draw to the next frame and the image flickers.

### Recorded audio (`WidgetRecordAudio`)

A recording gets its own blob URL, separate from the recorder's `recordedURL`, which is revoked on re-record or unmount. That URL is set on the litegraph `audioUI` DOM widget element, because `serializeValue` in `uploadAudio.ts` reads `element.src`, fetches the blob, and uploads it at serialization time.

### Resolution preview (`WidgetResolutionPreview`)

The preview reproduces `ResolutionSelector.execute` in `comfy_extras/nodes_resolution.py` (Comfy-Org/ComfyUI#16013). Rounding uses half-to-even like Python's `round()`; `Math.round` rounds ties up and would disagree with the backend.

### Combo widgets (`useComboWidget`, `WidgetSelectDefault`)

- Cloud asset widgets take their default from the user's cloud assets (spec default if present there, else the first asset), not from the server combo options. Server options list local files that may be missing from the cloud library and cause missing-model errors on undo or reload.
- A combo whose options have not loaded (`options: {}` with no `values`) does not mark its value invalid, so a value that will be valid does not flash the invalid ring.

### Dropdown behavior

- `FormDropdownInput.showPicker` must run synchronously inside a user-initiated handler to satisfy transient activation. It falls back to `click()` where `showPicker` is missing (Chrome < 99, Firefox < 101, Safari < 16).
- The dropdown menu does not `preventDefault` horizontal-dominant wheel events. Slow trackpad vertical scrolls include small horizontal jitter; cancelling them stopped native scrolling and left `VirtualGrid` rows blank. Horizontal swipe navigation is already blocked by `overscroll-behavior: none` on `html, body`.
- `useRestoreFocusOnViewportPointer` keeps the search input focused while the dropdown viewport is pressed, because Reka treats native scrollbar presses as focus-outside. The guard clears on a zero-delay timer and on `pointerup` and `pointercancel`, so a missing pointerup cannot block later outside clicks.

### Promoted multiline textarea (`createPromotedMultilineWidget`)

`SubgraphNode.widgets` is a projected getter, so the promoted textarea is registered directly with the DOM widget store as a host-owned widget. Returning undefined falls back to the store-backed projection.

## Consequences

Removing the microtask deferral requires re-testing on high-DPR Chrome with GPU acceleration. The resolution preview must change together with the backend formula. Audio serialization stays tied to the DOM element until `uploadAudio.ts` reads the value another way.
