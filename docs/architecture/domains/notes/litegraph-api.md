# LiteGraph public API notes

Constraints that code in the `litegraph-api` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Initialisation and app seams

- `litegraphInstance.ts` imports `LiteGraphGlobal` as a type only; the barrel constructs the singleton and registers it.
- Modules in the widget initialisation chain (such as `draw.ts`, reached from `BaseWidget`) read constants through `litegraph()` and never import the barrel, which would re-enter it and evaluate `LegacyWidget extends BaseWidget` before `BaseWidget` exists.
- `litegraph.ts` requests `./subgraph/Subgraph` after `./LiteGraphGlobal`, because of a circular dependency through the abstract factory in `configure`.
- New app-dependent behaviour (Vue, Pinia stores, pricing, DOM widgets) enters Litegraph through a registered provider or overridable hook with a working default, such as `SubgraphNode.createPromotedHostWidget` for promoted DOM host widgets. Existing direct imports of Vue and app stores (for example in `LGraph.ts`) are not a precedent for new ones.

## Legacy and mode members

- Canvas pointer events carry `canvasX` and `canvasY` in graph space, not canvas space; the property names are shipped to extensions and cannot change.
- `onAdded` fires before `configure()` when a node is loaded, because `LGraph.configure` adds each node before configuring it so its links can be created.
- `LiteGraphGlobal.reloadNodes(folder_wildcard)` is a legacy debug helper that re-appends every `<script>` whose src starts with `location.href + folder_wildcard`. Nothing in the repo calls it; it stays because extensions may.
- `LGraphCanvas.selectOnly` permits node selection only and disables node dragging, linking and other canvas edits; a press on empty canvas still pans or starts a rectangle selection (`setupCanvasDrag`). The getter is also true while `options.interactionMode.isSelectOnly()` is true.

## Node filtering, collapsed drawing and barrel exports

- `LGraphCanvas.filter`, falling back to `LGraph.filter` when unset, limits the add-node menu and the search box to node types whose `filter` property equals it.
- `LGraphCanvas` calls a node's `onDrawCollapsed` after it sets the node shadow, so a custom collapsed draw is shadowed; returning `true` ends the node's draw there.
- The `litegraph.ts` barrel exports `LGraphButton`, `MovingOutputLink`, `ToOutputRenderLink` and `ToInputFromIoNodeLink` for tests; no production module imports them from the barrel.
