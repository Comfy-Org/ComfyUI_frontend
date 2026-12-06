# Workflow management notes

Constraints that code in the `workflow-management` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Change tracker

- Node `flags` (including `skip_repeated_outputs`) affect only the editor and are excluded from the auto-queue comparison (`getExecutionGraphState`); the modified-state comparison (`graphEqual`) still compares them, so a flags-only change marks the workflow modified.
- `ChangeTracker.deactivate` must run while the workflow is still active and is a no-op afterwards, so callers switching workflows deactivate before moving the active pointer.
- `deactivate` always stores outputs and stores the viewport unless the graph has a pending camera, but captures canvas state only outside undo/redo, to avoid corrupting history.
- `ChangeTracker.prepareForSave` flushes the canvas into `activeState` only for the active tracker; saving an inactive workflow writes the snapshot `deactivate` captured unchanged.
- `ChangeTracker` groups undo steps from the `litegraph:canvas` events with `subType` `before-change` and `after-change` that `LGraphCanvas.emitBeforeChange` and `emitAfterChange` dispatch: it counts nested changes and captures canvas state when the outermost change ends. `LGraph.beforeChange` and `afterChange` call only the deprecated graph hooks and the canvases' optional `onBeforeChange`/`onAfterChange` hooks, which the app does not assign, so code that needs one undo step calls the canvas emitters or the active workflow's `changeTracker.beforeChange`/`afterChange`.

## Tab activity

- `workflowTabActivityStore` lets feature extensions write tab activity that the topbar reads, so the topbar never imports feature internals.

## Open, close and save

- `workflowService` keys `closingWorkflowCounts` by the workflow object, not its path, and `closeWorkflow` captures the path once at the start, because a rename during a close mutates `workflow.path` in place and a path key would leave the old path marked closing forever.
- `closeWorkflow` aborts only on an explicit `false` from the replacement or default load, because `app.loadGraphData` reports a configure failure by showing its own dialog and resolving `false`; a rejection still propagates.
- `closeWorkflow` removes the draft only after the store close, so a close that fails or aborts before it keeps its draft; `workflowStore.closeWorkflow` drops the tab and its draft before releasing or unloading the graph, so a failure there has already lost both.
- `discardSupersededLoad` leaves a superseded open as it found it: a saved file drops what it fetched, including a draft's modified mark, so a later save cannot write an empty graph; a temporary workflow keeps its content because it has no remote copy to refetch.
- `requireActiveStateForSave` refuses to save a workflow with no active state, because `JSON.stringify(null)` would overwrite the stored file with `null`.
- Code that treats a workflow with no open tab as closed must wait for `tabsRestored`, because until startup has restored the previous session's tabs (including drafts recreated from local storage) the workflow may simply not be restored yet.
- `workflowService.deleteWorkflow(workflow, silent, { stillTarget })` re-checks `stillTarget` after every await and stops when it is false. It returns true only when the workflow was deleted; false means the user cancelled, the target changed, or the close aborted because the replacement load failed.

## State anomaly telemetry

- `reportWorkflowStateAnomaly` only makes an anomaly visible; each call site recovers locally from the unexpected state.
- Its message is static because telemetry groups on it, its context carries only booleans and enum-like strings (never workflow names, paths or content), and reports are deduplicated per call site and workflow.

## Folder links

- `useFolderWorkflowsUrlLoader` opens every `.json` directly in the `?workflows=<folder>` folder in natural name order, reusing tabs that are already open.
- A folder name that is not one path segment, a repeated or bare param (which the preserved-query tracker stashes joined with `,`), or an empty folder opens nothing; if the first workflow fails to open, tabs are left unchanged.
- The `workflows` param survives sign-in redirects through the preserved-query stash and is then dropped, except while a Cloud deployment link is still to be picked, because that pick reloads the page and the next boot opens the folder again.

## Workflow actions menu

- `SubgraphBreadcrumb` and `AppModeToolbar` each mount their own graph/app toggle and `WorkflowActionsDropdown`, so one host unmounts and the other mounts as the mode flips.
- `WorkflowActionsDropdown` stops only the keys that open the reka trigger (`Enter`, space, `ArrowDown`) on a segment; other keydowns bubble so app-level keybindings keep working while a segment has focus.
- The `WorkflowActionsDropdown` trigger carries `role="group"` so it may carry the `aria-label` that names the menu through reka's `aria-labelledby`, and `tabindex="-1"` so reka's close-focus lands there and is forwarded to the active segment.

## User file timestamps

- `userFileStore` normalises the timestamps that save and rename responses return, which can be milliseconds or ISO strings from Go's `time.Time`; `syncFiles` stores a listing's `modified` value as received.

## Workflow model runtime interfaces

- `comfyWorkflow.ts` declares `WorkflowChangeTracker` and `WorkflowRuntime` as interfaces whose implementations (`ChangeTracker`, the draft store, settings) live elsewhere and are registered by the workflow store, because nearly every workflow consumer imports the model and importing the runtime directly would tie the model to the canvas and draft store, pull them into every consumer and form import cycles between the stores.
- A new runtime dependency of the workflow model is added to the interfaces and registered by the workflow store, never imported into `comfyWorkflow.ts`.
