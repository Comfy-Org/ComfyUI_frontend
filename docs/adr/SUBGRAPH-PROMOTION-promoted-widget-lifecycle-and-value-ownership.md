# ADR-SUBGRAPH-PROMOTION-promoted-widget-lifecycle-and-value-ownership: Promoted Widget Lifecycle and Value Ownership

Date: 2026-12-05

## Status

Accepted

## Context

ADR-SUBGRAPH-PROMOTION-represent-promoted-widgets-as-linked-inputs represents promoted widgets as linked host inputs, and ADR-SUBGRAPH-PROMOTION-defer-promoted-widget-registration-to-onadded defers their registration. The modules implementing them, and the promotion tests that cover rewires, reconfigure and paste, rely on further rules. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Lifecycle on rewire and paste

#### Demotion is deferred by a microtask

Disconnecting the interior link behind a promoted widget schedules the demotion in a microtask, which a same-tick reconnect cancels. The exception is a dynamic input that another remaining link binds (`_bindsRemainingLink`): `SubgraphNode` demotes its widget at once. This replaces an earlier design that demoted synchronously but deferred the `widgetValueStore` cleanup. That design left `hostNode.widgets` and the store disagreeing for one tick, which the Vue widget grid (`useProcessedWidgets`) read as a missing or duplicated widget. A genuine disconnect still fully demotes once the microtask runs.

#### Re-resolution keeps the stored value

When the interior widget backing a promotion is disconnected and another interior link remains, the input re-resolves to the remaining widget and emits a repromotion event. It keeps the store-backed value (`widgetValueStore.registerWidget`) so a user's edit is not overwritten. `linkIds` resolve in connection order, so the first connected interior widget seeds the store.

#### Edits reach the store through the widget callback

Canvas interaction wraps a projected widget in a transient concrete widget (`toConcreteWidget`). The edit reaches the store through the widget callback, not the projected widget's value setter.

#### One row per promoted input

A promoted textarea's host widget is a `DOMWidgetImpl` in `useDomWidgetStore`, created by `createPromotedHostWidget`. Every other promoted widget is a store projection. `_projectPromotedWidget` returns the existing `input._widget` when one is attached, so an input never gets both a DOM host and a projected row. The app adds a `SubgraphNode` to its graph before the subgraph's construction-time links resolve.

#### Reconfigure recognises existing inputs by id

A nested definition's `configure` recreates `SubgraphInput` objects and dispatches `input-added` with new references. The `SubgraphNode` listener matches existing inputs by id and does not add duplicates.

#### Paste clones the definition

Paste always clones a subgraph definition rather than sharing it, so two instances are linked only through the root graph, never through `rootGraph.subgraphs`. The clipboard serialises only the inbound links of copied nodes (`serializeItems`), so a pasted copy has an outbound link only to a downstream node copied with it, which `createClipboardLink` reconnects.

#### Registration waits for a real node id

While a node's id is `UNASSIGNED_NODE_ID`, no `widgetId` is minted, so nothing keyed by the shared construction-time id can leak into another instance (see ADR-SUBGRAPH-PROMOTION-defer-promoted-widget-registration-to-onadded).

### Value ownership details

- The host input owns the user-facing value and never writes it through; `adoptPromotedWidgetValue` must copy it onto the interior widget when unpacking or the edit is lost.
- `promotedInputSource` is resolved by walking the live link, so it is derived data and never stored on the projected widget.
- `promotedInputWidget` projects a store-backed descriptor that reads type, value and options by `widgetId`, so the row list does not rebuild and re-key on every edit. `name` is the fixed slot name (the widgetId derives from it); `label` is mutable. Canvas edits go through a transient concrete widget, so the descriptor's `callback` is the only bridge back to the store.
- `applyPromotedWidgetControl` runs `control_after_generate` on the host because the interior widget is link-fed and its value is dead. A host input with an incoming link is fed externally and is skipped. Executed widgets are tracked in a `WeakSet` keyed by instance to support `before` mode without stale state across reloads.
- Widget demotion after a disconnect is deferred by a microtask so a same-tick reconnect (a rewire) can cancel it, except when another remaining link binds the dynamic input, which demotes at once.
- `createPromotionErrorReconciler` counts hosts once because `onNodeAdded` is replayed for existing nodes; the demote event fires before the widget leaves the host input, so the host-keyed candidate is removed explicitly.
- `resolveLiftChain` walks one host per level and falls back to the shallowest resolvable surface (fail-open). Lifted entries display the host title because `SubgraphNode.type` is a UUID.
- Migration resolves a host input by name, because source-id matching misses primitive bypasses. When several links feed a subgraph input, the first connected source is the representative, matching `SubgraphNode`.

## Consequences

- Rewiring a promoted input never drops or duplicates sibling promoted widgets.
- Code that reads promotion state must allow for one microtask of delay after a disconnect.
- Deleting either a copy or the original leaves the survivor intact, independent of deletion order.
- Promoted values keep a single owner across edits, rewires, control-after-generate and unpacking; new code must read values through the host input, not the interior widget.
