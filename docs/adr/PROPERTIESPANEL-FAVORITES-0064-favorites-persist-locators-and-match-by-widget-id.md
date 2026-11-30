# ADR-PROPERTIESPANEL-FAVORITES-0064: Favorites persist locators and match by WidgetId

Date: 2026-11-30

## Status

Proposed

## Context

The properties panel lets a user favorite widgets. Favorites are saved per
workflow in `graph.extra.favoritedWidgets`. Each entry names a node by its
`NodeLocatorId` (the containing subgraph definition's UUID, or none for the
root, plus the local node ID) and a widget by its name.

ADR-SUBGRAPH-PROMOTION-0009 makes a promoted widget a host-scoped entity: its
UI identity is the host node locator plus the `SubgraphInput.name`. Workflows
saved before linked-input promotion favorited a promoted widget through its
interior source node and widget, which the UI must no longer persist.

At runtime a widget's canonical identity is its `WidgetId`,
`rootGraphId:localNodeId:name`. The panel row, the canvas context menu, and the
Vue node each hold a different object for the same promoted widget. All of
them share one `WidgetId`.

## Decision

1. Persist `{ version: 2, favorites: [{ nodeLocatorId, widgetName }] }`. For a
   promoted widget the entry names the host's locator and the subgraph input
   name.
2. Match favorites by `WidgetId` at runtime. `isFavorited` and
   `toggleFavorite` take the node and the widget and compare
   `getWidgetIdForNode(node, widget)` with the IDs derived from the saved
   entries.
3. Treat a missing or older `version` as legacy input and migrate it in memory
   on load. Read a `{ nodeId, widgetName }` entry as a root node. An entry on an
   interior widget that one host promotes becomes that host's entry. An entry
   on an interior widget that no host promotes stays as it is. An entry on a
   widget that several hosts promote is dropped with `console.warn`, as
   app-mode selections are.
4. Loading never writes `graph.extra.favoritedWidgets`. The next favorite
   change writes the migrated list with the version marker. Until then the
   legacy data stays on disk and each load migrates it again, with the same
   result.

## Considered options

### Persist the raw `WidgetId`

Rejected. A `WidgetId` begins with the root graph's ID. A workflow saved
without an ID, or with the zero UUID, gets a new root ID on every load, so every
saved ID would stop matching. The local node ID in a `WidgetId` also does not
say which subgraph definition holds the node, so resolving it means searching
every graph. App mode stores `WidgetId`s in `linearData` and then ignores
the graph segment when it resolves them. A locator names the containing
definition and needs no root ID.

### Migrate without a version marker

Rejected. Once favoriting an interior widget directly is valid, an interior
entry is ambiguous: it may be a legacy favorite on a promoted source or a
current favorite on the interior widget. The version marker separates the two,
so the migration applies only to legacy data and never rewrites a current
favorite.

### Write the migrated list back on load

Rejected. Opening a workflow would change its data and mark it modified when
the user changed nothing.

## Consequences

- Every surface that shows the same widget shows the same favorite state,
  because they compare one `WidgetId`.
- Opening a legacy workflow leaves it unmodified. Its favorites keep the
  legacy format on disk until a favorite changes.
- Runtime matching relies on node IDs being unique across a workflow and its
  subgraph definitions, the same assumption `nodeDataStore` and
  `widgetValueStore` make.
