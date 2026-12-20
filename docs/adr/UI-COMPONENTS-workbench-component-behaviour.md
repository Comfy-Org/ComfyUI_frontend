# ADR-UI-COMPONENTS-workbench-component-behaviour: Workbench component behaviour decisions

Date: 2026-12-05

## Status

Accepted

## Context

Workbench components (topbar, actionbar, sidebar, dialogs, search) carry
layout, accessibility and interaction choices that are not visible in their
templates. These records were moved out of code comments when the repository
adopted a no-comments policy.

## Decision

### Layout

- `LiteGraphCanvasSplitterOverlay` (`graphMeetsAgentPanel`): the graph's right
  gutter is dropped when it meets the agent panel, because the panel's own
  gutter already spaces the two and a second one reads as a gap.
- `TopMenuSection` mounts `PartnerNodesRunCaption` only when the actionbar is
  docked, the complement of `ComfyActionbar`'s `!isDocked` mount on the same
  storage key, so at most one caption renders.
- `ComfyActionbar` `dockedProgressContainer` must be the bordered actionbar
  card, not the inner button row: the progress bar is `absolute inset-0` and
  sits flush with its container's bottom.
- `BuilderFooterToolbar` renders both save labels as invisible zero-height
  sizers so the button keeps the width of the wider label when it switches.
- `VueNodeSwitchPopup` steps aside while node selection mode is active, which
  keeps the canvas clear of everything but the graph and its banner.
- `SideToolbar.canvasGutter` measures the gutter token through a probe
  element, because `getComputedStyle` returns custom properties unresolved.
- `SidebarIcon` sizes its label `w-max` against the rail instead of the
  padded button box, which is too narrow for one-line labels, and falls back
  to the label as tooltip so a label clamped to two lines is always readable.

### `WorkflowActionsDropdown`

- Only the keys that open the reka trigger (`Enter`, space, `ArrowDown`) are
  stopped on a segment; other keydowns bubble so app-level keybindings keep
  working while a segment has focus.
- The trigger element carries `role="group"` so it may carry the
  `aria-label` that names the menu through reka's `aria-labelledby`, and
  `tabindex="-1"` so reka's close-focus lands there and is forwarded to the
  active segment.

### `FormColorPicker`

Typed text is kept as a free-text draft and committed only on blur or Enter
when it parses as 6- or 8-digit hex, so partial input such as `#f` does not
round-trip through the picker and snap to black.

### `PartnerNodesEducationCard`

A card request is retired as soon as its workflow stops being active, so it
neither shows on another workflow nor resurfaces on returning to its own.

### `CloudRunButtonWrapper`

A sales-managed plan has no self-serve checkout, so the run button stays a run
button and lapsed access routes through sales.

### Node search and libraries

- `NodeSearchBoxPopover.revealSlotForDroppedLink`: search offers nodes whose
  socket for the dragged type exists only under an unselected DynamicCombo
  option. Both link-release paths (search box and context menu) select that
  option before connecting, or the link is dropped with only a console
  warning.
- `NodeLibrarySidebarTab.handleSearch` applies no minimum query length,
  because a length threshold does not make sense for Chinese, Japanese or
  Korean input.
- `ModelLibrarySidebarTab`: the tree derives from a committed query
  (`activeSearchQuery`) updated by `SearchInput`'s debounced emit, so the
  recompute-and-mount cost runs once per typing pause. Result folders
  auto-expand once per key per query (`autoExpandedSearchKeys`): a background
  reload opens only newly appearing folders and a folder the user collapsed
  stays collapsed. In asset mode the library loads eagerly, since it resolves
  from one cached walk; `Comfy.ModelLibrary.AutoLoadAll` remains the opt-in
  for the request-per-folder path.

### `EssentialTile.nodeName`

For nodes and partner/API nodes this is the registered class name. For
blueprints it is `SubgraphBlueprint.<filename>`, with the bare blueprint JSON
filename (no extension, no `local-` prefix).

## Consequences

These behaviours are protected by component tests where they exist. A change
to any of them is a product change and should be made deliberately, not as a
side effect of refactoring.
