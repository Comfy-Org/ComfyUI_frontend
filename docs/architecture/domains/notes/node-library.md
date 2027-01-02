# Node library notes

Constraints that code in the `node-library` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Drag to canvas

- `useNodeDragToCanvas` tracks the drop position from `dragover`, because Firefox `dragend` can report stale coordinates and `drag` can fire with (0, 0) (Mozilla bug 1773886).
- `useNodeDragToCanvas` installs a capture-phase pointerdown blocker so LiteGraph's empty-canvas hit-test does not deselect a click-placed node.

## `ComfyNodeDefImpl`

- `category` is writable because the bookmark system assigns nodes to custom folders.
- The raw `display_name` and `description` fields use TypeScript `private`, not `#private`, because `#private` reads throw through Vue's store proxy. Locale resolution of those fields on read is in the i18n notes.
- Bookmark re-categorisation must clone with the prototype-preserving `clone`, or the locale accessors vanish.
- Optional inputs with `defaultInput` migrate to `forceInput`, which distinguishes the null state (for example `seed_override`).

## Search and library

- `NodeSearchBoxPopover.revealSlotForDroppedLink`: search offers nodes whose socket for the dragged type exists only under an unselected DynamicCombo option, so both link-release paths (search box and context menu) select that option before connecting, or the link is dropped with only a console warning.
- Node definition filter ids use dot notation: core filters are `core.<name>` (`core.deprecated`, `core.experimental`, `core.dev_only`, `core.subgraph`); an extension uses `<extension>.<name>`.
- `nodeDefStore.nodeDefs` lists saved subgraph blueprints before the server's node definitions so blueprints surface first in the node library sidebar.
- `NodeLibrarySidebarTab.handleSearch` applies no minimum query length, because a length threshold does not make sense for Chinese, Japanese or Korean input.
- `highlightQuery()` emits only slices of the node display name, so the display name is the HTML injection point in search results; `NodeSearchListItem.test.ts` pins the escaping, and the e2e checks that nothing upstream writes the name as `innerHTML`.
- `EssentialTile.nodeName` is the registered class name for nodes and partner/API nodes, and `SubgraphBlueprint.<filename>` for blueprints, with the bare blueprint JSON filename (no extension, no `local-` prefix).

## Node help

- `nodeHelpService` rejects HTML responses, because SPA fallbacks return 200 HTML for missing docs.
