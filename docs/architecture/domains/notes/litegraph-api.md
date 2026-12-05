# LiteGraph public API notes

Constraints that code in the `litegraph-api` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Initialisation and app seams

- `litegraphInstance.ts` imports `LiteGraphGlobal` as a type only; the barrel constructs the singleton and registers it.
- Modules in the widget initialisation chain (such as `draw.ts`, reached from `BaseWidget`) read constants through `litegraph()` and never import the barrel, which would re-enter it and evaluate `LegacyWidget extends BaseWidget` before `BaseWidget` exists.
- Litegraph never imports the app layer (Vue, Pinia stores, pricing, DOM widgets); app-dependent behaviour enters through a registered provider or overridable hook with a working default, such as `SubgraphNode.createPromotedHostWidget` for promoted DOM host widgets.
