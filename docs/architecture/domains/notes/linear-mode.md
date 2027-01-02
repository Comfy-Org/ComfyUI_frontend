# App mode (linear mode) run surface notes

Constraints that code in the `linear-mode` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Output tracking

- `linearOutputStore` watches `activeJobId` and the job-to-workflow path mapping together, because `execution_start` arrives over the WebSocket and the mapping arrives from the queuePrompt HTTP response (`storeJob`) in either order; `onJobStart` fires once both are known, and `trackedJobId` prevents a second start.
- On returning to app mode, `linearOutputStore` tracks the current job only if it belongs to the active workflow, and re-applies latent previews that arrived while away only for such a job; any new selection or preview path must make the same check.
- When a job completes with images, `linearOutputStore` drops its skeletons and latents but keeps its image items pending until `resolveIfReady` reports that history outputs have loaded, because removing them when the history asset appears leaves a gap where neither renders; the next job completion drops any still pending.
- `OutputHistory` selects the most recent item on load or tab switch, this workflow's in-progress items first, then history, and skips the global pending slot because it may belong to another workflow.
- `DropZone` renders a `<div>` instead of a `<button>` once playable media is shown, because video controls and `AudioPreviewPlayer` buttons nested in a `<button>` are invalid markup; drops stop propagation so global handlers do not create a new node.

## App mode store

- `appModeStore.displayViewMode` lags `viewMode` by two frames so a toggle mounting mid-switch renders the old mode, then animates; it lives in the store to outlive the unmounting toggle.
- In `WorkflowActionsDropdown`, each view-mode segment's behaviour and aria follow `viewMode`, while segment order follows `displayViewMode` (display-inactive first, display-active last); that reorder on a mode switch is what the `TransitionGroup` animates.
