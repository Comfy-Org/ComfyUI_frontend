# ADR-NODE-MENU-render-canvas-and-link-menus-in-vue: Render canvas and link menus in Vue

Date: 2026-12-02

## Status

Proposed

## Context

ADR-NODE-MENU-run-legacy-node-menu-callbacks-in-vue put the node menu in the Vue menu and ran legacy callbacks
there. The canvas background, reroute, link, and link stack menus still opened
the native `LiteGraph.ContextMenu`, so the graph had two menu stacks with
different styling, keyboard support, and accessibility.

The canvas Add Node item built every category level inside a callback
(`LGraphCanvas.onMenuAdd`). A Vue menu cannot nest a menu built that way,
because the callback needs a live parent `ContextMenu`. The link menu reused the
same callback to add and connect a node.

Undo for native menu actions comes from `changeTracker` patching
`ContextMenu.prototype.close`. A Vue menu never calls it.

## Decision

Litegraph builds the canvas, reroute, link, and link stack items as before and
hands them to `graphMenuHooks.showMenu`. When the app has set the hook, the app
prepares and translates the items, projects them with `projectLegacyMenu`, and
shows them in the same Vue menu as the node menu, in both renderers. Without the
hook, litegraph opens the native menu.

A right-click on the body of a node the canvas draws calls the `openNodeMenu`
hook, which opens the Vue node menu, so the node menu is the same in both
renderers. Litegraph has no native node menu left: `getNodeMenuOptions` returns
the node's own `getMenuOptions`, or the app's items, behind the node's
`getExtraMenuOptions` and the app's hook items, and the static callbacks that
only its built-in items used are gone. Slot menus keep their native path.

Add Node is declarative. Litegraph's `createAddNodeMenuItem` returns one item
whose submenu lists node categories, built by the generic `buildCategoryMenu` in
`src/base/common/categoryMenu.ts`. Both renderers show that item, and
`onMenuAdd` opens the same entries in the native menu. The link version
connects the new node to the link origin. Litegraph records what each item
lists and how it adds a node, and the app reads that record with
`getAddNodeMenuContext` when it shows the menu. The app adds the node filter
there, and on the canvas version an Advanced Node Search entry under Add Group
that opens the node search box at the click point.

An item that builds its submenu in a callback stays a command. Choosing it runs
the callback, which opens a native submenu at the pointer without a parent
menu.

The Vue menu captures canvas state after every chosen item, so undo records
menu actions on both paths.

The Add Node submenu in the Vue menu opens with a search field that lists every
matching node type across all categories. It uses `createTermSearch` from
`src/platform/searchRanking/termSearch.ts`, the same matcher as the combo widget's filter,
and reaches the projected item through `setLegacyMenuFilter`. The native menu
has no field.

The design-system menu marks its parts with `data-part`. The Classic theme
preset uses them to give the Vue menus the native menu's metrics: 12px rows,
square corners, and a `>` with a cyan edge on submenu rows. The graph menus
also take this look when nodes render on the litegraph canvas under the Auto
node menu style, whatever the theme, so they match the canvas around them, and
under the Classic style in either renderer. Other menus and themes keep the
design-system look.

On the litegraph canvas the node menu also keeps the native menu's order:
widget items first, then the node's own actions, Bypass and copies, and Delete
last. `LITEGRAPH_NODE_MENU_SECTIONS` holds that order beside the Vue nodes
order, and the `Comfy.NodeMenu.Style` setting picks it under Auto on the
litegraph canvas. `CLASSIC_NODE_MENU` is a separate preset that restores the
menu from before the Vue port: its order, wording, and Mode and Properties
submenus.

## Alternatives

- Keeping the classic renderer on native menus keeps two menu stacks alive.
- Replacing Add Node with only the search box removes browsing by category.
- Porting slot menus now overlaps open slot menu work and waits on its author.
- Porting the link release menu needs a new close and reset contract with the
  node search popover.

## Consequences

Extensions that select `.litecontextmenu` or `.litemenu-entry`, wrap
`LiteGraph.ContextMenu`, or read the `title`, `className`, or `scale` options
no longer see the canvas, node, and link menus. The removed `LGraphCanvas` statics are
`onShowMenuNodeProperties`, `onMenuResizeNode`, `onMenuNodeCollapse`,
`onMenuToggleAdvanced`, `onMenuNodeMode`, `onMenuNodeShapes`, `onMenuNodeClone`,
`onNodeAlign`, `createDistributeMenu`, `showMenuNodeOptionalOutputs`, and
`showEditPropertyValue`. The node panel (`showShowNodePanel`, `createPanel`,
`closePanels`) stays, and the node menu opens it from Properties Panel in
litegraph rendering mode. An extension that replaced one of them to restyle the native
submenu, as ComfyUI-Easy-Use does, sets a property nothing calls; the menu
already ignored those replacements with Vue nodes. HTML item labels render as text.
Callbacks that call `getFirstEvent()` or `close()` on the parent menu receive
none. Extensions that find Add Node by its `onMenuAdd` callback no longer find
it; they match its `content` instead, and the item keeps any `disabled` flag
they set. Replacing `onMenuAdd` now changes only the Add Node entry of the
native link-release menu. The canvas Align and group Color items declare their
submenus, so the menus no longer call `onGroupAlign` or `onMenuNodeColors`;
both stay for extensions that call them. `LGraphNode.onMenuNodeOutputs` and
`onNodeOutputAdd` are removed: only the deleted output submenu called them. Browser tests that drive these menus query menu roles instead of
native classes.

Extensions migrate as follows. Add items through the `getCanvasMenuItems` and
`getNodeMenuItems` extension hooks instead of patching `getCanvasMenuOptions` or
editing the rendered menu. A callback reads the pointer event from its third
argument instead of calling `getFirstEvent()`, and returns `true` to keep the
menu open instead of calling `close()`. An extension that changes an
item's label between opens returns a new item object each time, so the new
label is translated too. Labels are plain text.
