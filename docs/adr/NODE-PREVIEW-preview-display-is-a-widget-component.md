# ADR-NODE-PREVIEW-preview-display-is-a-widget-component: Preview display is a widget component

Date: 2026-11-17

## Status

Accepted

## Context

A node's preview zone appears only when outputs or live frames arrive. Users
want to size it before the first run, and to switch it off on nodes whose
previews they do not need. The only existing control is
`node.hideOutputImages`, which extensions set and users cannot change.

A user-sized preview height already uses a widget component under the canonical
preview name. Widget components share one [lifecycle and persistence contract](WIDGET-COMPONENTS-shared-component-lifecycle-and-persistence.md).

## Decision

Model the user's choice as a three-state preview display: `auto` shows the
zone when content arrives, `shown` reserves it before content arrives, and
`hidden` shows no zone even when outputs or live frames arrive.

Store `shown` and `hidden` as a widget component registered with the shared
lifecycle, keyed by the `WidgetId` of the node's own preview name. A regular
node's own preview name is the canonical preview name, the identity its saved
preview height uses, so a reserved zone keeps the height the user drags it to.
A subgraph node's own preview name is a reserved name, `$$subgraph-host-preview`,
that no preview exposure takes, because the first exposure on a host is named
after the canonical preview name; sharing it would let demoting that exposure
delete the host's choice. `auto` is the absence of a component, so workflows
stay sparse and an older frontend ignores the new property.

On a subgraph node, `hidden` hides the live preview of the work inside it and
every promoted preview. A display per exposure is a follow-up (FRONT-4152).

`node.hideOutputImages` stays the extension default and applies only while the
user has chosen nothing. Outputs and live frames stay in the node output store;
`hidden` only stops rendering, so switching back shows the latest output at
once. The preview system derives the effective display, which folds in
`hideOutputImages`. Vue nodes and the canvas's subgraph activity preview read
the effective display; the canvas's own image previews read the user's chosen
display. A subgraph node's promoted previews read the chosen display too:
`hideOutputImages` means a node draws its own preview, which says nothing about
the previews it exposes. Neither renderer draws the zone of a collapsed node.

## Alternatives considered

- Treating a saved preview height as "show the zone" needs no new state, but it
  cannot express `hidden`, and clearing the height would also discard the size
  the user chose.
- A node property outside the component registry would need its own rename,
  removal, copy, and snapshot rules, which the widget-component contract exists to
  prevent.

## Consequences

The node context menu offers every display other than the user's current
choice. A node that cannot show a preview gets no entries while its choice is
`auto`, and keeps them while a choice is stored, so a saved choice can always be
cleared. Undo, redo, save, and reload restore the display and the zone height
through the shared component contract, without preview-specific lifecycle hooks.

Fitting the node to its preview media is a second component on the same
preview name, `previewFit`, stored only while on. While it is on, a corner
resize of a Vue node sets the node's height from its width, or its width from
its height when the drag moved further vertically, so the preview shows its
media without gaps; turning it on fits the node once, in the same undo step.
It changes only how the user's resize lands: new media with a different aspect
ratio does not resize the node until the next resize.
