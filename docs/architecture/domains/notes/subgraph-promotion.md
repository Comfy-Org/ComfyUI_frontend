# Subgraph widget promotion notes

Constraints that code in the `subgraph-promotion` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Rewire and reconfigure

- When the interior widget behind a promotion disconnects and another interior widget link remains connected, the input re-resolves to that remaining widget, emits a repromotion event, and keeps the store-backed value (`widgetValueStore.registerWidget`) so the user's edit is not overwritten.
- `linkIds` resolve in connection order, so the first connected interior widget seeds the store.
- Nested promotion resolves the deepest interior widget, so an input fed by another promoted input still receives widget state and a `widgetId`.
- `SubgraphNode` does not register promoted widget state while its id is `UNASSIGNED_NODE_ID`, which every unadded `SubgraphNode` shares, so a discarded clipboard clone cannot leak its value to a later instance; `onAdded()` registers once a real id exists.
- Subgraph input and output names are deduplicated with an `_N` suffix (`nextUniqueName`: `seed` becomes `seed_1`); extensions matching slots by name must expect it.
- `reorderSubgraphInputs` and `reorderSubgraphOutputs` change only the definition; instances follow via `inputs-reordered` and `outputs-reordered`. Inputs end up widgetless-first regardless of the requested order.
- A nested definition's `configure` recreates `SubgraphInput` objects and dispatches `input-added` with new references; the `SubgraphNode` listener matches existing inputs by id and adds no duplicates.

## Promoted rows

- A host input is promoted exactly when it carries a `widgetId`; its source resolves through the subgraph input link (`resolveSubgraphInputTarget`).
- On conversion (`subgraph-converted`), `promoteRecommendedWidgets` promotes `seed` and every widget of `CLIPTextEncode`, `LoadImage`, `SaveImage` and `PreviewImage` nodes (`isRecommendedWidget`); other widgets need an explicit promote.
- A promoted textarea's host widget is a `DOMWidgetImpl` in `useDomWidgetStore`, created by `createPromotedHostWidget`; every other promoted widget is a store projection.
- `_projectPromotedWidget` returns the existing `input._widget` when one is attached, so an input never gets both a DOM host and a projected row; the app adds a `SubgraphNode` to its graph before the subgraph's construction-time links resolve.
- `promotedInputWidget` projects a store-backed descriptor that reads type, value and options by `widgetId`, so the row list does not rebuild and re-key on every edit.
- A promoted descriptor's `name` is the fixed slot name, from which the `widgetId` derives; `label` is mutable.
- `renameWidget` writes only labels (the widget, its widget value store state and its backing input slot) and never changes the widget or input name or the `widgetId`, because a promoted input derives its identity from them.
- `renameWidget` fires `node:slot-label:changed` for every node it renames, not only subgraph nodes, so a listener cannot assume the node is a subgraph node.
- `createPromotedHostWidgetIdLookup` anchors on the host `SubgraphNode` inputs, which own the promoted `widgetId`, and walks host to interior once to key each host widget by the interior source it projects, so a consumer that finds an interior source looks up the host value key without a reverse walk per source.
- Canvas interaction wraps a projected widget in a transient concrete widget (`toConcreteWidget`), so an edit reaches the store only through the descriptor's `callback`, never through the projected widget's value setter.

## Value ownership

- The host input owns the user-facing value and never writes it through to the interior widget; new code reads promoted values through the host input, and a linked promotion's value changes only by editing the promoted widget on the host (ADR-SUBGRAPH-PROMOTION-represent-promoted-widgets-as-linked-inputs).
- `adoptPromotedWidgetValue` must copy the host value onto the interior widget when unpacking, or the edit is lost.
- `promotedInputSource` is resolved by walking the live link; it is derived data and is never stored on the projected widget.
- `applyPromotedWidgetControl` runs `control_after_generate` on the host, because the interior widget is link-fed and its value is dead; a host input with an incoming link is fed externally and is skipped, and `before` mode must not carry stale state across reloads.

## Errors and migration

- `createPromotionErrorReconciler` counts hosts once, because `onNodeAdded` is replayed for existing nodes; the demote event fires before the widget leaves the host input, so the host-keyed candidate is removed explicitly.
- `resolveLiftChain` walks one host per level and falls back to the shallowest resolvable surface (fail-open); lifted entries display the host title because `SubgraphNode.type` is a UUID.
- Promotion migration resolves a host input by name, because source-id matching misses primitive bypasses; when several links feed a subgraph input, the first connected source is the representative, matching `SubgraphNode`.

## Demotion timing

- When the last connected interior widget link behind a promoted widget disconnects, `SubgraphNode` schedules the demotion in a microtask, and a reconnect in the same tick (a rewire) cancels it, so the host widget, its `widgetId` and its store-backed value survive. A genuine disconnect fully demotes once the microtask runs. If no connected interior widget remains but another link still binds a dynamic input (`_bindsRemainingLink`), the input demotes at once.
- Rewiring a promoted input must never drop or duplicate sibling promoted widgets or lose the user's value, extending the host-owned value model of ADR-SUBGRAPH-PROMOTION-represent-promoted-widgets-as-linked-inputs. Demoting synchronously and deferring only the `widgetValueStore` cleanup let `hostNode.widgets` and the store disagree for one tick, which `useProcessedWidgets` read as a missing or duplicated widget, and demoting and rebuilding on every rewire tears down and recreates the widget and its value.
- Code that reads promotion state must allow one microtask of delay after a disconnect.
