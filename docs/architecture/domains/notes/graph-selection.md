# Graph selection notes

Constraints that code in the `graph-selection` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Legacy views and accessors

- `SelectedItemsView` (`canvas.selectedItems`) is a snapshot of the selection store taken when the property is read; its `add`, `delete` and `clear` dispatch selection commands without editing the snapshot, so callers re-read `canvas.selectedItems` to observe the result.
- Per-item `selected` accessors run for every item on every frame, so they memoize `selectionStore` per active pinia and read its state directly, bypassing the action wrapper.
