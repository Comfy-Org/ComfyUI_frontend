# ADR-LINEAR-OUTPUTS-linear-mode-output-tracking-per-workflow: Linear mode output tracking per workflow

Date: 2026-12-05

## Status

Accepted

## Context

Linear (app) mode shows in-progress and finished outputs for the active workflow while jobs from other tabs may run at the same time. The output store and its components explained their ordering and scoping rules in code comments. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Job start race (`linearOutputStore`)

The store watches `activeJobId` and the job-to-workflow path mapping together. The path mapping can arrive after `activeJobId`, because `execution_start` comes over the WebSocket and the mapping comes from the queuePrompt HTTP response (`storeJob`). `onJobStart` fires once both are known. `trackedJobId` prevents a second start when the mapping arrives after the id.

### Workflow scoping

On returning to app mode, the store tracks the current job only if it belongs to the active workflow; otherwise it would adopt another tab's job. Latent previews that arrived while away are re-applied only for a job of the active workflow.

### History handoff

`resolveIfReady` keeps in-progress items visible until the caller reports that history outputs have loaded. Removing them as soon as the history asset appears would leave a gap where neither in-progress nor history items render.

### Initial selection (`OutputHistory`)

On load or tab switch the most recent item is selected: in-progress items for this workflow first, then history. The global pending slot is skipped because it may belong to another workflow.

### `DropZone` markup

Once playable media is shown, the drop zone renders a `<div>` instead of a `<button>`, because video controls and `AudioPreviewPlayer` buttons nested in a `<button>` are invalid markup. Drops stop propagation so global handlers do not create a new node.

## Consequences

Output tracking must not assume `activeJobId` and the workflow path arrive in order. Any new selection or preview path must check that the job belongs to the active workflow.
