# ADR-NODE-MENU-graph-context-menu-renderer-home: Graph context menu renderer home

Date: 2026-12-02

## Status

Proposed

## Context

The Vue node, group, image, and selection menus were spread across
`src/composables/graph`, `src/components/graph`, and `src/composables`, and were
recorded as part of the selection toolbox. The section and action identities
that order the Vue menu lived in litegraph's types/nodeMenu.ts,
although litegraph never read them. ADR-NODE-MENU-action-identity-for-menu-assembly to 0003 govern this code,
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
`useMoreOptionsMenu.ts` to open it, `useCanvasContextMenus.ts`,
`useContextMenuTranslation.ts`, and `nodeMenu.ts` for action identities.

The native `ContextMenu`, its extension-facing types, `contextMenuCompat`, and
the canvas menu producers stay in litegraph and in the `graph-canvas` domain.
They are the extension contract.

Shared menu policy moves out of litegraph:

- `menuActionNodes` in the canvas selection adapter returns the nodes a node
  menu action applies to. Every native node menu callback uses it.
- `packages/litegraph/src/menuLabel.ts` detects, sanitizes, and reads the text of markup
  labels for both the native menu and the Vue projection.
- `@comfyorg/graph-model/nodeColorChoices` builds the node colour list and
  names an item's colour for every colour picker.

The app shapes native menus through `graphMenuHooks` in litegraph instead of
patching litegraph's classes. Litegraph calls each hook when it is set: extra
canvas and node menu items, a handler that may open its own menu for a
right-click, and a step that prepares items before a native menu renders. The
app never replaces an `LGraphCanvas` method or the `LiteGraph.ContextMenu`
constructor. `contextMenuCompat` only warns when an extension replaces a menu
method.

## Alternatives

- A home in `src/workbench` needs a suppression for every renderer import.
- Keeping `nodeMenu.ts` in litegraph keeps app-only identities in the vendored
  layer.
- Moving `contextMenuCompat` into the home would make the extension service in
  platform import the renderer layer.
- A separate PR for the litegraph extraction would rebase the same open menu
  PRs twice.
- Wrapping `LGraphCanvas` methods from the app made `contextMenuCompat` tell the
  app's wrappers apart from extensions' patches. Extensions load after the app
  installs its wrappers, so that diff never found an item.
- Rendering every native menu in Vue would also remove the hooks, but it
  changes how the canvas, link, and slot menus look and needs its own design.

## Consequences

Open PRs that edit the moved files or the native menu callbacks must rebase.
The selection toolbox record no longer claims the menus. A new menu action
belongs in the home and registers its identity in `nodeMenu.ts`. An unknown
node mode chosen from the native menu logs one warning instead of one per node.
Extensions that patch `getCanvasMenuOptions` see untranslated item labels,
because translation now runs only when a native menu renders. Each item object
is translated once, so an extension that reuses an item and rewrites its label
between opens shows the new label untranslated.
