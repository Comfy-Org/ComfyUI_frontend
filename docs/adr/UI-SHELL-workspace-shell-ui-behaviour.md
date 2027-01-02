# ADR-UI-SHELL-workspace-shell-ui-behaviour: Workspace Shell UI Behaviour

Date: 2026-12-05

## Status

Accepted

## Context

Several shell-level UI modules depend on browser or library behaviour. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- `WORKSPACE_INSET_RIGHT`: body-portaled overlays centre on the raw viewport, so docked surfaces publish their width in this variable and overlays offset by it.
- `useTimelineScrub`: pointer capture can throw for a non-active pointer id; scrubbing continues on bubbling events.
- `draggableList.ts` is derived from TahaSh/drag-to-reorder under the MIT licence; its licence notice must remain in the file. `is-idle` is re-added after a frame so CSS transitions do not animate the stale drag transform.
- `imagePreview` toggles pointer events so `elementFromPoint` can hit-test images.
- `appModeStore.displayViewMode` lags `viewMode` by two frames so a toggle mounting mid-switch renders the old mode, then animates; it lives in the store to outlive the unmounting toggle.
- `electronDownloadStore` listens before reading the snapshot but holds live events until it is applied, so downloads never move backwards; listeners are isolated so one throwing subscriber cannot stop the others.

## Consequences

The MIT notice is a licence obligation, not a comment, and is exempt from comment removal.
