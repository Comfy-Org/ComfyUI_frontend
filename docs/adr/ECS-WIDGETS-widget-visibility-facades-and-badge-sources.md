# ADR-ECS-WIDGETS-widget-visibility-facades-and-badge-sources: Widget visibility facades and badge sources

Date: 2026-12-05

## Status

Accepted

## Context

Widget visibility is a data component (ADR-ECS-entity-component-system, ADR-ECS-WIDGETS-widget-entities-with-a-legacy-layer)
behind legacy `hidden`, `hideInPanel` and `advanced` fields, and node badges
are computed from store state. These records were moved out of code comments
when the repository adopted a no-comments policy.

## Decision

### Advanced gating per surface

Registration `options.advanced` gates only the Vue node and panel surfaces:
the legacy canvas has no advanced section and renders those widgets as plain
rows. The runtime `widget.advanced` property, written by extensions, always
gates the canvas surface and reaches the Vue node and panel surfaces only
when `options.advanced` is absent, matching the legacy read precedence
`options.advanced ?? widget.advanced`. A write only toggles a surface between
`shown` and `advanced` (`setWidgetAdvanced`); a surface at `never` stays
`never`.

### Canvas rows

A connection-suppressed widget renders no control but keeps its legacy-canvas
row, which anchors the input slot dot and the widget name
(`occupiesCanvasRow`).

### Legacy writes

All legacy hiding (registration metadata, legacy hidden type markers, runtime
extension writes) is extension suppression, so un-hiding restores the
widget's static surface tiers (`applyLegacyHiddenWrite`). Un-hiding in the
panel restores the panel to the Vue node tier (`setWidgetHiddenInPanel`).

### Badge store instantiation

`nodeBadges` instantiates its source stores before creating the computed,
because a store's first instantiation mutates `pinia.state` and would
invalidate the computed.

## Consequences

Legacy field reads and writes must go through these facades to keep the
precedence rules. New badge sources must be instantiated outside the badge
computed.
