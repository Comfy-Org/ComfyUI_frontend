# ADR-WIDGET-RENDERING-legacy-widget-compatibility-rules: Legacy Widget Compatibility Rules

Date: 2026-12-05

## Status

Accepted

## Context

Canvas widgets in litegraph must accept values, options and patterns from
saved workflows and extensions, and native browser pickers. The rules below
lived in code comments in `BaseWidget.ts`, `LGraphNode.ts`, `ColorWidget.ts`,
`ComboWidget.ts`, `utils/widget.ts` and `widgetFormProof.ts`. They were moved
here when the repository adopted a no-comments policy.

## Decision

### Connection-suppressed rows (`isWidgetRowVisible`, `getLayoutWidgets`, `updateComputedDisabled`)

An upstream link suppresses a widget's control on every surface, but the row
stays in layout so it anchors the connected slot dot and the widget name. A
promoted host widget has its own visibility, so suppressing an interior widget
fed by the subgraph boundary leaves the host visible.

### Options shim (`unwrapOptionsShim`, `installOptionsShim`, `hidden` setter)

Extensions assign a widget's options facade back to itself, so the shim proxy
is unwrapped to avoid `_rawOptions` aliasing a proxy and recursing. Widget
adoption copies property descriptors, so the adopter rebinds the shim to
itself. Hidden writes made while the widget type forces hiding (for example
`converted-widget`) are not stored, so restoring the type recovers the
registration-time state.

### Naming and values (`drawWidget`, `getWidgetStep`, `coerceNumericWidgetValue`, `proveWidgetForm`)

The draw method is `drawWidget` because custom widgets already define `draw`.
`step` is scaled by 10 in legacy definitions, so a non-zero `step2` wins; a
missing or zero `step2` falls back to `step` times 0.1, using 10 when `step`
is missing or zero.
Numeric values are coerced at render time so a bad persisted or extension
value cannot throw inside the render loop. `proveWidgetForm` must receive the
array core produced before the extension hook ran; the final array makes the
identity check meaningless.

### Browser pickers (`ColorWidget`, `ComboWidget`)

One shared colour input is reused because browsers fire no event when the
picker is cancelled, so per-use inputs would leak. The picker opens on the
next animation frame so Chrome positions it at the pointer; Firefox on Windows
always opens it top-left. Combo menus add items with `addItem` so duplicate
file names stay distinct.

## Consequences

- Changes to widget layout must keep suppressed rows.
- The options shim can be removed only with the legacy visibility options.
