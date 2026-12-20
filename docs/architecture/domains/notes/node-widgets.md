# Node widgets notes

Constraints that code in the `node-widgets` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Widget value store

- `stripGraphPrefix` strips only genuine UUID segments, because node ids can contain colons for other reasons (remapped `insert_workflow` ids).
- `announceValue` announces the value of a locally created widget, because registration alone does not reach the agent document.
- Widget order reconciliation never drops a tracked widget id.
- `ownedWidgetNameKey` treats the same widget object occupying several array slots (transiently, during an index-assignment reorder) as one widget, never a name collision, and never renames it.

## DOM widget state

- `DomWidgetState.active` means the widget's node is in the graph or subgraph the canvas shows: `app` recomputes it on every `litegraph:set-graph` event, so a DOM widget of another graph stays registered in `domWidgetStore` but inactive.

## Visibility facades

- Legacy `hidden`, `hideInPanel` and `advanced` reads and writes go through the widget visibility facades, which keep the legacy precedence rules.
- Registration `options.advanced` gates only the Vue node and panel surfaces; the legacy canvas has no advanced section and renders those widgets as plain rows.
- Runtime `widget.advanced`, written by extensions, always gates the canvas surface and reaches the Vue node and panel surfaces only when `options.advanced` is absent, matching the legacy precedence `options.advanced ?? widget.advanced`.
- `setWidgetAdvanced` only toggles a surface between `shown` and `advanced`; a surface at `never` stays `never`.
- A connection-suppressed widget renders no control but keeps its legacy-canvas row, which anchors the input slot dot and the widget name (`occupiesCanvasRow`).
- All legacy hiding (registration metadata, legacy hidden type markers, runtime extension writes) is extension suppression, so un-hiding restores the widget's static surface tiers (`applyLegacyHiddenWrite`); un-hiding in the panel restores the panel to the Vue node tier (`setWidgetHiddenInPanel`).
- Widgets holding non-syncable state, such as a Three.js viewport, set `hideInPanel`: they render on the node but not in the right side panel, because a second instance there would diverge.
- A promoted host widget has its own visibility, so suppressing an interior widget fed by the subgraph boundary leaves the host visible. The row rule for connection-suppressed widgets is in ADR-ECS-WIDGETS-widget-entities-with-a-legacy-layer.
- Hidden writes made while the widget type forces hiding (for example `converted-widget`) are not stored, so restoring the type recovers the registration-time state.

## Dynamic inputs

- `liveAutogrowGroupOf` identifies an autogrow group from the node's own `comfyDynamic.autogrow` registration, confirmed with `resolveAutogrowOrdinal`, not from the input name's shape, which has false positives and negatives.
- `revealDynamicInputSlot` verifies the socket exists after selecting options, because search reports types reachable only through nested combos, and rolls back any selection on failure, so link-release and search never leave a node half-changed.

## Named widget values

- Core serialization produces `widgets_values` and `widgets_values_named` from a single read. An extension serialize hook, or `SubgraphNode.serializeFromStoreState` for `widgets_values`, can replace either afterwards, so a consumer of the final payload cannot assume they match (ADR-WIDGET-SERIALIZATION-agent-wire-widget-form-is-proven-not-derived).
- A named map holds one value per name, so with repeated names it keeps only the last widget's value and is not a lossless replacement for `widgets_values`.
- Diffing the two registers (`namedValuesShadowDiff`) compares each widget instance individually, because collapsing positional values into a name-keyed map hides the value of an earlier same-named widget.

## Primitive node

- The primitive node in `widgetInputs.ts` mutates its output in place on disconnect; removing and re-adding the output breaks dragging a link over the same link.

## Options shim (`BaseWidget`)

- Extensions assign a widget's options facade back to itself, so `unwrapOptionsShim` unwraps the shim proxy to keep `_rawOptions` from aliasing a proxy, which would make the `hidden` setter recurse.
- The `BaseWidget` constructor installs options before value, because DOM widgets put value get and set on the options object.
- Widget adoption copies property descriptors, so the adopter rebinds the shim to itself. The shim can be removed only together with the legacy visibility options.

## Naming and values

- The widget draw method is `drawWidget` because custom widgets already define `draw`.
- `getWidgetStep`: legacy definitions scale `step` by 10, so a non-zero `step2` wins; a missing or zero `step2` falls back to `step` times 0.1, using 10 when `step` is missing or zero.
- `coerceNumericWidgetValue` coerces numeric values at render time so a bad persisted or extension value cannot throw inside the render loop.
- `proveWidgetForm` must receive the array core produced before the extension serialize hook ran; passing the final array makes its identity check meaningless.

## Extension-removed controls

- An input with `control_after_generate: true` gets a linked widget that chooses the control-after-generate mode; a string value names the initial mode directly.
- rgthree `Seed (rgthree)` and the efficiency-nodes KSamplers remove the frontend value control in `onNodeCreated`, so a seed widget may have no `control_after_generate` companion.

## Browser pickers

- `ColorWidget` reuses one shared colour input because browsers fire no event when the picker is cancelled, so per-use inputs would leak.
- `ColorWidget` opens the picker on the next animation frame so Chrome positions it at the pointer; Firefox on Windows always opens it top-left.
- When `getOptionLabel` is set, `ComboWidget` adds one menu item per value with `addItem`, so values with duplicate labels (duplicate file names) stay distinct.
