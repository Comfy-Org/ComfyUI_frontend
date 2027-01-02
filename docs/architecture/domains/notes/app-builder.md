# App builder notes

Constraints that code in the `app-builder` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Builder UI

- `BuilderFooterToolbar` renders both save labels as invisible zero-height sizers so the button keeps the width of the wider label when it switches.
- `VueNodeSwitchPopup` steps aside while node selection mode is active, which keeps the canvas clear of everything but the graph and its banner.
