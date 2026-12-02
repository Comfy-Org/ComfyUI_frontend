# ADR-NODE-MENU-0067: Graph context menu renderer home

Date: 2026-12-02

## Status

Proposed

## Context

The Vue node, group, image, and selection menus were spread across
`src/composables/graph`, `src/components/graph`, and `src/composables`, and were
recorded as part of the selection toolbox. The section and action identities
that order the Vue menu lived in `src/lib/litegraph/src/types/nodeMenu.ts`,
although litegraph never read them. ADR-NODE-MENU-0001 to 0003 govern this code,
but nothing tied them to one place.

The native LiteGraph menu repeated policy that is not specific to litegraph. Six
node menu callbacks each decided whether an action applies to the node or to
the whole selection. Two align submenus were copies. The native menu and the
Vue projection each had their own test for markup labels.

The menu code imports the canvas store, the properties panel store, media
clipboard helpers, and Vue node utilities under `src/renderer`. The layer rule
(base, platform, workbench, renderer) rejects a home in `src/platform` or
`src/workbench`.

## Decision

The graph context menu lives in `src/renderer/extensions/graphContextMenu`, as
the `graph-context-menu` domain with enforced deep imports. Other modules use
its public entry points: `NodeContextMenu.vue` to mount the node menu,
`useMoreOptionsMenu.ts` to open it, `useGroupContextMenu.ts`,
`useContextMenuTranslation.ts`, and `nodeMenu.ts` for action identities.

The native `ContextMenu`, its extension-facing types, `contextMenuCompat`, and
the canvas menu producers stay in litegraph and in the `graph-canvas` domain.
They are the extension contract.

Shared menu policy moves out of litegraph:

- `menuActionNodes` in the canvas selection adapter returns the nodes a node
  menu action applies to. Every native node menu callback uses it.
- `src/base/dom/menuLabel.ts` detects, sanitizes, and reads the text of markup
  labels for both the native menu and the Vue projection.

## Alternatives

- A home in `src/workbench` needs a suppression for every renderer import.
- Keeping `nodeMenu.ts` in litegraph keeps app-only identities in the vendored
  layer.
- Moving `contextMenuCompat` into the home would make the extension service in
  platform import the renderer layer.
- A separate PR for the litegraph extraction would rebase the same open menu
  PRs twice.

## Consequences

Open PRs that edit the moved files or the native menu callbacks must rebase.
The selection toolbox record no longer claims the menus. A new menu action
belongs in the home and registers its identity in `nodeMenu.ts`. An unknown
node mode chosen from the native menu logs one warning instead of one per node.
