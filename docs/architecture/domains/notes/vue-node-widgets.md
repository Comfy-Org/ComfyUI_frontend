# Vue node widget runtime (shared technical module) notes

Constraints that code in the `vue-node-widgets` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## DOM widget overlay

- `DomWidgets.vue` assigns `widgetState.pos` a new array only when the viewport (`lastViewport`), the first selected node and its `renderArea` (`lastSelected`), or the widget's computed coordinates changed, because `ds.offset`, `ds.scale` and `node.renderArea` are non-reactive; an unchanged frame keeps the array identity so downstream watchers do not rerun, and every consumer of DOM widget position reads `widgetState.pos`.
- `DomWidget.vue` reruns positioning on visibility transitions (for example LOD low-quality flipping), because a hidden widget's state is not updated and must be repositioned against the current viewport when it reappears.
- `reportDomWidgetMountFailure` deduplicates reports by message and caps them per session, because whatever breaks `appendChild` for one DOM widget usually breaks it for all of them and widgets remount on every visibility flip.

## Custom widgets

- `widgetStore` guards a null `getCustomWidgets` result, because extension code is untrusted.

## Widget entity access

- `widgetLive` resolves the live litegraph node and widget behind a widget id for writes and live callbacks only (value writes, button callbacks); widget reads in `widgetEntity` go through the widget value store.

## Uploads

- Browsers may report an empty MIME type for a file with no extension, so a video-only upload route rejects an untyped extensionless file the same way it rejects an extensionless video (`isUntypedOrVideoWithoutExtension`).

## Image preview drawing

- `useImagePreviewWidget` defers image draws with `queueMicrotask`: on Chrome with GPU acceleration and a high DPR, `drawImage(canvas)` and `drawImage(img)` in the same synchronous pass cause FPS of 2 to 10 and memory spikes near 18 GB. `requestAnimationFrame` is not used because it moves the draw to the next frame and the image flickers. Removing the deferral requires re-testing on high-DPR Chrome with GPU acceleration.

## Resolution preview

- `WidgetResolutionPreview` reproduces `ResolutionSelector.execute` in `comfy_extras/nodes_resolution.py` (Comfy-Org/ComfyUI#16013) and must change together with it. Rounding is half-to-even like Python's `round()`, because `Math.round` rounds ties up and would disagree with the backend.

## Combo widgets

- `useComboWidget` takes a cloud asset widget's default from the user's cloud assets (the spec default if present there, else the first asset), not from the server combo options, which list local files that may be missing from the cloud library and cause missing-model errors on undo or reload.
- `WidgetSelectDefault` does not mark a value invalid while the combo's options have not loaded (`options: {}` with no `values`), so a value that will be valid does not flash the invalid ring.

## Dropdowns

- `FormDropdownInput.showPicker` must run synchronously inside a user-initiated handler to satisfy transient activation, and falls back to `click()` where `showPicker` is missing (Chrome < 99, Firefox < 101, Safari < 16).
- `FormDropdownMenu` does not `preventDefault` horizontal-dominant wheel events: slow trackpad vertical scrolls carry horizontal jitter, and cancelling them stopped native scrolling and left `VirtualGrid` rows blank. Horizontal swipe navigation is already blocked by `overscroll-behavior: none` on `html, body`.
- The form dropdown popover's `free-edge` resize handle is its free horizontal edge: the bottom edge, or the top edge when the panel grows up (`growsUp` flips the vertical drag); the corner handles move that same edge.
- The form dropdown keeps its resized panel size in session storage and raises it to the current minimum panel size on read (`atLeastMinimumSize`), so a size saved under an older, smaller minimum still opens at a usable size.
- `THUMBNAIL_SIZE` (min, default, max) is the dropdown thumbnail tile width in CSS pixels.
- `useRestoreFocusOnViewportPointer` keeps the search input focused while the dropdown viewport is pressed, because Reka treats native scrollbar presses as focus-outside. The guard clears on a zero-delay timer and on `pointerup` and `pointercancel`, so a missing pointerup cannot block later outside clicks.

## Promoted multiline textarea

- `createPromotedMultilineWidget` registers the promoted textarea directly with the DOM widget store as a host-owned widget, because `SubgraphNode.widgets` is a projected getter.

## Image crop

- `WidgetImageCrop` re-requests its preview only when its own source changes, so retrying a failed fetch needs a remount.

## Node preview loading

- `useNodePreview` in `useNodeImage.ts` tells a stalled load from a rejected one with a timeout sentinel compared by identity, not with a flag set by the timeout callback. It reports one failure per URL after retries, not one per attempt, so telemetry separates stalls from failures.

## Text preview sanitizing

- `TextPreviewWidget` never treats raw `modelValue` as author HTML: `[[label|url]]` links are swapped for placeholders, then the text is HTML-escaped before linkification, so bracketed text that looks like a tag (`<lora:style:0.8>`) displays literally.
- `linkifyHtml` matches only http(s), ftp, file and www URLs, and its URL character class includes `&` and `;`, so an escaped `&amp;` stays in the link and the `href` decodes to the original URL. A URL ending in an escaped character links through the entity without its `;` (`&amp`, `&lt`), leaving the `;` outside the link.
- The result is sanitized with DOMPurify against an allowlist of `a` and `br` with `href`, `target` and `rel`, because raw websocket progress text flows into this widget. Any new `v-html` surface fed by server or extension data escapes before transforming and sanitizes with an allowlist sized to what it renders.
