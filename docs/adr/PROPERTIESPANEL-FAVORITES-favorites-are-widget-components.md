# ADR-PROPERTIESPANEL-FAVORITES-favorites-are-widget-components: Favorites are widget components

Date: 2026-11-30

## Status

Proposed

## Context

The properties panel lets a user favorite widgets and lists the favorites in a
user-chosen order. Workflows saved so far keep that list in
`graph.extra.favoritedWidgets`, in three shapes: unversioned
`{ nodeId, widgetName }` entries, unversioned `{ nodeLocatorId, widgetName }`
entries, and `{ version: 2, favorites: [{ nodeLocatorId, widgetName }] }`.

ADR-SUBGRAPH-PROMOTION-represent-promoted-widgets-as-linked-inputs makes a promoted widget a host-scoped entity whose
UI identity is the host node plus the `SubgraphInput.name`. Unversioned
workflows favorited a promoted widget through its interior source.

ADR-WIDGET-COMPONENTS-shared-component-lifecycle-and-persistence already gives durable per-widget data one shared
lifecycle: components keyed by `WidgetId`, persisted in node properties, moved
on rename, removed with the widget, copied with the node, and restored by undo
snapshots.

## Decision

1. A favorite is a widget component, `widgetFavorite: { rank: number }`,
   defined with `defineWidgetComponentStore` and registered in
   `widgetComponentStores`. It persists in node properties as
   `favoritedWidgets: { [widgetName]: rank }`.
2. The favorites list is every favorite component in the root graph whose
   widget is live, sorted by rank and then by `WidgetId`, so equal ranks sort
   the same way every time. Reordering rewrites the ranks of the listed rows.
   A new favorite takes the next rank after the highest one.
3. `isFavorited` and `toggleFavorite` read and write the component by
   `getWidgetIdForNode(node, widget)`. A promoted widget's `WidgetId` is the
   host's, so its favorite lives on the host under the subgraph input name.
4. Copying a favorited node copies the favorite, as it copies every other
   widget component. The copy appears as a second entry.
5. Normalize forward. When a root graph is configured and no node in the
   workflow has favorite components, any `graph.extra.favoritedWidgets` is
   converted into components in saved order. When components exist they are
   authoritative and the `extra` list is ignored. Either way the list is
   removed from the live `graph.extra`.
6. The conversion keeps the promoted-host rules for unversioned data. A
   `nodeId` entry names a root node. An entry on an interior widget that one
   host promotes moves to that host's input. One that several hosts promote is
   dropped with a `console.warn`. One that no host promotes stays on the
   interior widget. Version 2 entries are already host-scoped and convert
   directly.
7. Opening a workflow does not mark it modified. The conversion runs inside
   `configure`, before the change tracker records its post-load baseline, so
   the baseline already holds the components and the legacy list derived
   from them.
8. Compatibility exception to normalizing forward: every serialization of a
   root graph also writes `extra.favoritedWidgets` in the unversioned shape
   that frontends before widget favorite components read,
   `{ favorites: [{ nodeLocatorId, widgetName }] }`, ordered by rank. It is
   derived from the components inside `LGraph.asSerialisable` by one pure
   function, `legacyFavoritedWidgets`, and never kept in sync at runtime. A
   favorite on a promoted host input is written as its interior source locator
   and widget name when the subgraph input has exactly one connected source,
   and is left out otherwise. Remove this exception, and the conversion in
   decision 5, once supported frontends all read favorite components.

Component keys use the root graph ID and the node's local ID. Local IDs are
unique within a root graph: loading remaps colliding node IDs across subgraph
definitions, and registering a node with a taken ID mints a new one.

## Considered options

### Keep an ordered list in `graph.extra`

Rejected as the source of truth. A list beside the graph needs its own rules
for widget rename, widget and node removal, copy and paste, node ID collisions,
undo snapshots, and promoted widgets on hosts. The component lifecycle already
provides all of them, and ADR-WIDGET-COMPONENTS-shared-component-lifecycle-and-persistence forbids feature-specific
lifecycle hooks. The list survives only as a derived, write-only copy for
older frontends (decision 8).

### Persist the raw `WidgetId`

Rejected. Its first segment is the root graph ID, which a workflow saved
without an ID, or with the zero UUID, regenerates on every load. Components
persist by widget name on the owning node and derive the `WidgetId` when the
node is adopted.

### Let the `extra` list win when both formats are present

Rejected. Every save writes both, so the list would always win and the
components would never be read back. The list cannot hold favorites on a
promoted input with several sources, nor equal ranks from pasted copies.

### Convert legacy favorites when the panel opens

Rejected. The conversion would run after the change tracker's baseline, so
opening a workflow would mark it modified, and favorites would only migrate if
the panel was opened before saving.

## Consequences

- Rename, removal, copy and paste, collision recovery, undo, and promoted
  widgets follow the shared component lifecycle without favorites-specific
  code.
- Pasting a favorited node adds a favorite. Users remove it like any other.
- Older frontends see the legacy list. A promoted favorite whose input has
  several interior sources does not appear there.
- Known limitation: when a workflow saved by this version is edited in an
  older frontend, its favorite changes land only in `extra`. On reopening
  here the node components win, so those changes are ignored. A cheap
  detection is possible but not built: on load, derive the legacy list from
  the components and compare it with the saved `extra` list. Older frontends
  leave the list untouched unless the user changed a favorite, so a mismatch
  means one did, and the `extra` list could then be converted instead.
- `LGraph.configure` calls the legacy conversion for root graphs, and
  `LGraph.asSerialisable` calls the legacy writer. Both live in
  `src/core/graph/favoritedWidgets.ts`.
