# LiteGraph public API notes

Constraints that code in the `litegraph-api` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Initialisation and app seams

- `litegraphInstance.ts` imports `LiteGraphGlobal` as a type only; the barrel constructs the singleton and registers it.
- Modules in the widget initialisation chain (such as `draw.ts`, reached from `BaseWidget`) read constants through `litegraph()` and never import the barrel, which would re-enter it and evaluate `LegacyWidget extends BaseWidget` before `BaseWidget` exists.
- New app-dependent behaviour (Vue, Pinia stores, pricing, DOM widgets) enters Litegraph through a registered provider or overridable hook with a working default, such as `SubgraphNode.createPromotedHostWidget` for promoted DOM host widgets. Existing direct imports of Vue and app stores (for example in `LGraph.ts`) are not a precedent for new ones.

## Legacy and mode members

- Canvas pointer events carry `canvasX` and `canvasY` in graph space, not canvas space; the property names are shipped to extensions and cannot change.
- `LiteGraphGlobal.reloadNodes(folder_wildcard)` is a legacy debug helper that re-appends every `<script>` whose src starts with `location.href + folder_wildcard`. Nothing in the repo calls it; it stays because extensions may.
- `LGraphCanvas.selectOnly` permits node selection only and disables node dragging, linking and other canvas edits; a press on empty canvas still pans or starts a rectangle selection (`setupCanvasDrag`). The getter is also true while `options.interactionMode.isSelectOnly()` is true.
