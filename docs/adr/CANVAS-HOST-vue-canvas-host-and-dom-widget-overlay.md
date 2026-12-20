# ADR-CANVAS-HOST-vue-canvas-host-and-dom-widget-overlay: Vue canvas host and DOM widget overlay

Date: 2026-12-05

## Status

Accepted

## Context

The Vue components that host the litegraph canvas (`GraphCanvas`, `GraphView`,
`DomWidgets`) bridge reactive stores and non-reactive litegraph state. These
records were moved out of code comments when the repository adopted a
no-comments policy.

## Decision

### DOM widget positioning

`lgCanvas.ds.offset`, `ds.scale` and `node.renderArea` are plain non-reactive
values. `DomWidgets.vue` compares the viewport with the last frame
(`lastViewport`) and the first selected node and its `renderArea` with
`lastSelected`, and assigns `widgetState.pos` a new array only when the
viewport or selection changed or the widget's computed coordinates differ; an
unchanged frame keeps the same array identity so downstream watchers do not
rerun. In
`DomWidget.vue`, visibility transitions (for example LOD low-quality flipping)
also rerun positioning, because an invisible widget's state is not updated
while hidden and must be repositioned against the current viewport when it
reappears.

### `reportDomWidgetMountFailure`

Whatever breaks `appendChild` for one DOM widget usually breaks it for every
DOM widget, and widgets remount on every visibility flip, so reports are
deduplicated by message and capped per session.

### Progress and telemetry watchers

The execution progress watcher in `GraphCanvas` needs no `deep: true`:
`nodeLocationProgressStates` returns a new record on every progress event. It
also depends on `currentGraph`, so stale progress bars clear when navigating
back to the root graph. The Desktop task-completion watcher in `GraphView`
needs no `deep: true` either: `queueStore.tasks` is a new array on every
change and `TaskItemImpl` instances are replaced, never mutated.

### Template input downloads

`GraphView` always calls `templateInputDownloadStore.completeGraphSync` after
template input transfers, even when rebinding them failed. The transfers did
finish, and holding them would keep the run action stuck in a finalizing
state. The rebind failure is reported separately.

### `isSelectOnly`

The canvas pointer and key dispatch and the command store read the
select-only interaction mode themselves (ADR-CANVAS-INTERACTION-agent-node-picking-policy). The
document-level paste, drop and history listeners guard with `isSelectOnly`, so
any new document-level edit path has to opt in.

## Consequences

Making the viewport reactive would let the manual comparison go. Until then,
any new consumer of DOM widget position must go through `widgetState.pos`
identity, and new document-level edit listeners must check `isSelectOnly`.
