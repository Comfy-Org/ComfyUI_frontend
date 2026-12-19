# Workbench shell layout notes

Constraints that code in the `workbench-shell` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Layout

- Body-portaled overlays centre on the raw viewport, so docked surfaces publish their width in `WORKSPACE_INSET_RIGHT` and overlays offset by it.
- `LiteGraphCanvasSplitterOverlay` drops the graph's right gutter when it meets the agent panel (`graphMeetsAgentPanel`), because the panel's own gutter already spaces the two.
- `TopMenuSection` mounts `PartnerNodesRunCaption` only when the actionbar is docked, the complement of `ComfyActionbar`'s `!isDocked` mount on the same storage key, so at most one caption renders.
- `ComfyActionbar`'s `dockedProgressContainer` must be the bordered actionbar card, not the inner button row, because the progress bar is `absolute inset-0` and sits flush with its container's bottom.
- `SideToolbar.canvasGutter` measures the gutter token through a probe element, because `getComputedStyle` returns custom properties unresolved.
- `SidebarIcon` sizes its label `w-max` against the rail instead of the padded button box, which is too narrow for one-line labels, and falls back to the label as tooltip so a label clamped to two lines is always readable.
- In `splitterConstants`, the `*_SIZE` constants (`SIDE_PANEL_SIZE`, `CENTER_PANEL_SIZE`, `SIDEBAR_MIN_SIZE`, `BUILDER_MIN_SIZE`) are percentages of the splitter and the `*_WIDTH` constants are pixels; `LiteGraphCanvasSplitterOverlay` converts the pixel minimums to percentages of the available splitter width.
- `CENTER_PANEL_MIN_WIDTH` is the width the pinned side panels always leave for the graph canvas, and `PROMPT_PANEL_WIDTH` is the default right-side panel width while it shows the prompt panel.
