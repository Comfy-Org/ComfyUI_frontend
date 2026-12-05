# ADR-WORKBENCH-SHELL-0109: Workbench shell, dialogs, navigation and component behaviour

Date: 2026-12-05

## Status

Accepted

## Context

The workbench shell (topbar, actionbar, sidebar, docked panels, overlays),
the dialog stack, and the router carry layout, accessibility, settlement and
routing rules that their templates and types do not show. Deep links must
survive sign-in and onboarding redirects, unknown paths must not hang the
splash screen, and dialog callers wait on promises that must settle. These
decisions were recovered from code comments in the comment purge.

## Decision

### Dialog stack

`dialogStore.showDialog` raises an existing dialog with the same key instead
of wiring the new caller.

- Prompts sharing a key are serialised FIFO per key so every caller's promise
  settles; distinct keys stay concurrent. A flow that must survive an open
  shared prompt passes its own key.
- A prompt key must not match a non-prompt dialog's key (such as
  `global-error`): `showDialog` would raise that open dialog without attaching
  the prompt's resolver, and the promise would never settle. The same happens
  if an evicted dialog's `onRemoved` throws inside `createDialog`: that prompt
  rejects while its dialog stays open, and the next prompt on its key raises
  the stale dialog and never settles.
- `onRemoved` fires exactly once when a dialog leaves the stack for any
  reason, including eviction at the 10-dialog cap; promise settlement belongs
  there. `onClose` carries user-intent side effects and never fires on
  eviction.
- Removal matches by identity, because reentrant callbacks can replace a
  dialog under the same key, and the active key falls back only if its dialog
  is gone.
- Extension dialogs are prefixed `extension-` so they cannot collide with
  internal dialogs.

### Navigation

- **Preserved query definitions**: every namespace a loader hydrates must be
  listed in `PRESERVED_QUERY_DEFINITIONS` for the router to capture it
  automatically. A namespace only in `PRESERVED_QUERY_NAMESPACES` is captured
  only if its own code calls `capturePreservedQuery` (as `SHARE_AUTH` and
  `PAYMENT_WORKSPACE` do); otherwise the deep link is lost.
- **`stripAfterCapture`**: strip-marked keys are removed from the URL before
  navigation completes, so later guards and views read them from the stash.
  Because the stash is then the only carrier, captures for that namespace
  merge into it and an empty value clears a key; other namespaces replace on
  capture.
- **`rejectRepeated` and `markEmpty`**: a repeated or bare (`?key`) value is
  captured as an ambiguous marker (values joined with `,`, or a lone `,`)
  instead of picking one. The marker is outside any real id's character set,
  so it reads back as invalid rather than as one of several values or as
  absent.
- **Unmatched routes**: unknown paths redirect to root and the auth guard
  routes from there. The reported error message is static so all unmatched
  paths group into one issue. The path rides along as context, truncated
  because it is attacker-supplied, but not redacted, because routes are static
  literals and secrets travel in the query string, which is excluded.
- **Base path (`getBasePath`)**: Desktop always routes from `/`. Cloud uses
  Vite's build-time `BASE_URL`. A self-hosted web build uses
  `window.location.pathname`, so it works behind a reverse-proxy subpath such
  as `http://mysite.com/ComfyUI/`.

### Shell

- `WORKSPACE_INSET_RIGHT`: body-portaled overlays centre on the raw viewport,
  so docked surfaces publish their width in this variable and overlays offset
  by it.
- `useTimelineScrub`: pointer capture can throw for a non-active pointer id;
  scrubbing continues on bubbling events.
- `draggableList.ts`: `is-idle` is re-added after a frame so CSS transitions
  do not animate the stale drag transform. Its licence obligation is recorded
  in ADR-PLATFORM-FRONTEND-0100.
- `imagePreview` toggles pointer events so `elementFromPoint` can hit-test
  images.
- `appModeStore.displayViewMode` lags `viewMode` by two frames so a toggle
  mounting mid-switch renders the old mode, then animates. It lives in the
  store to outlive the unmounting toggle.
- `electronDownloadStore` listens before reading the snapshot but holds live
  events until the snapshot is applied, so downloads never move backwards.
  Listeners are isolated so one throwing subscriber cannot stop the others.

### Layout components

- `LiteGraphCanvasSplitterOverlay` (`graphMeetsAgentPanel`): the graph's
  right gutter is dropped when it meets the agent panel, because the panel's
  own gutter already spaces the two and a second one reads as a gap.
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

### Interaction and accessibility

- `WorkflowActionsDropdown`: only the keys that open the reka trigger
  (`Enter`, space, `ArrowDown`) are stopped on a segment; other keydowns
  bubble so app-level keybindings keep working while a segment has focus. The
  trigger element carries `role="group"` so it may carry the `aria-label` that
  names the menu through reka's `aria-labelledby`, and `tabindex="-1"` so
  reka's close-focus lands there and is forwarded to the active segment.
- `FormColorPicker`: typed text is a free-text draft committed only on blur
  or Enter when it parses as 6- or 8-digit hex, so partial input such as `#f`
  does not round-trip through the picker and snap to black.
- `PartnerNodesEducationCard`: a card request is retired as soon as its
  workflow stops being active, so it neither shows on another workflow nor
  resurfaces on returning to its own.
- `CloudRunButtonWrapper`: a sales-managed plan has no self-serve checkout,
  so the run button stays a run button and lapsed access routes through sales.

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
- `EssentialTile.nodeName`: for nodes and partner/API nodes this is the
  registered class name. For blueprints it is `SubgraphBlueprint.<filename>`,
  with the bare blueprint JSON filename (no extension, no `local-` prefix).

## Consequences

- A promise that settles in `onRemoved` cannot hang while prompt keys stay
  distinct from non-prompt dialog keys and neither `onClose` nor `onRemoved`
  throws. `closeDialog` calls `onClose` before it removes the dialog, so a
  throwing `onClose` can leave the dialog open without calling `onRemoved`,
  unless `onClose` first opened a dialog that evicted it at the stack cap. New
  dialogs must settle in `onRemoved`. The agent consent dialog
  (`useAgentConsent`) still settles only in `onClose`, so if the cap evicts it
  its promise stays pending.
- Adding a URL loader requires adding its namespace definition.
- A change to any component behaviour above is a product change and should be
  made deliberately, not as a side effect of refactoring.
