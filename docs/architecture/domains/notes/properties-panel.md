# Properties panel notes

Constraints that code in the `properties-panel` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Favorites and settings tabs

- Favorites whose node or widget no longer exists resolve to null instead of being dropped at once.
- `NodeSettings` receives either all nodes or all groups, never a mix; groups have no `mode`, so node state cannot be set for them.
- `TabSettings` shows node settings without an accordion when they are the only kind that applies; when several kinds apply, each is wrapped in a `PropertiesAccordionItem`.
- `TabSubgraphInputs`: a widget value edit must not require a new row descriptor; the same row reflects the store change through a live getter, which keeps render keys stable.

## Favorited widget storage

- `favoritedWidgetsStore` stores favorites in `workflow.extra.favoritedWidgets`, identified by node locator id plus widget name, so they travel with the workflow file when it is saved, shared or opened elsewhere, because a favorite names a node in one graph and a global user setting would not travel and would name unrelated nodes in other workflows.
- The favorite key format is persisted in user files, so changing it requires a migration of `workflow.extra.favoritedWidgets`.
