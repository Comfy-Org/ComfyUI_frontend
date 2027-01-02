# ADR-WORKFLOW-LIFECYCLE-open-close-and-workflow-model-invariants: Open, Close and Workflow Model Invariants

Date: 2026-12-05

## Status

Accepted

## Context

Opening, closing and saving workflows races with renames, superseded opens
and failed graph loads, and the workflow model must stay independent of the
canvas runtime. These records were moved out of code comments when the
repository adopted a no-comments policy.

## Decision

### `workflowService` close registry

`closingWorkflowCounts` is keyed by the raw workflow object, not its path. A
rename during a close mutates `workflow.path` in place, so a path key would
strand the original path as "closing" forever. `closeWorkflow` captures the
path once, at the start, for the same reason.

### `closeWorkflow` failure handling

Only an explicit `false` from the replacement or default load aborts the
close, because `app.loadGraphData` reports a configure failure by showing its
own dialog and resolving `false`; it never rejects for that case. A rejection
still propagates. The draft is removed only after the store close has
happened, so a tab that failed to close keeps its draft.

### `discardSupersededLoad`

A superseded open leaves the workflow as it found it. A saved file drops what
it fetched, including a draft's modified mark, so a later save cannot write an
empty graph. A temporary workflow has no remote copy to refetch, so it keeps
its content, as closing it does.

### `getDefaultWorkflow`

The default workflow is returned without a document identity, so every
caller mints its own id and two default tabs never share one.

### `comfyWorkflow` module boundaries

`WorkflowChangeTracker` and `WorkflowRuntime` are interfaces declared in the
workflow model and implemented elsewhere (`ChangeTracker`, the draft store,
settings), registered by the workflow store. This keeps `comfyWorkflow.ts` free
of imports from the canvas runtime, draft persistence and settings.

### `requireActiveStateForSave`

Saving requires an active state. An unloaded workflow has none, and
`JSON.stringify(null)` would overwrite the stored file with `null`.

### `reportWorkflowStateAnomaly`

Call sites recover locally from unexpected in-memory state; the report only
makes the occurrence visible. The message is static because telemetry groups
on it. Context carries only booleans and enum-like strings, never workflow
names, paths or content. Reports are deduplicated per call site and workflow.

### `tabsRestored`

Until startup has restored the previous session's tabs, including drafts
recreated from local storage, a workflow with no open tab may simply not be
restored yet. Code that treats "not open" as "closed" must wait for this flag.

### `useFolderWorkflowsUrlLoader`

`?workflows=<folder>` opens every `.json` directly in that folder in natural
name order, reusing tabs that are already open. A folder name that is not one
path segment, a repeated or bare param (which the preserved-query tracker
stashes joined with `,`), or an empty folder opens nothing. If the first
workflow fails to open, tabs are left unchanged. The param survives sign-in
redirects through the preserved-query stash and is then dropped, except while
a Cloud deployment link is still to be picked, because that pick reloads the
page and the next boot opens the folder again.

### Workflow schema

`widgets_values` accepts the object form, which VHS nodes use for dynamic
widgets. It also keeps `null` entries in both forms, because
`LGraphNode.serialize` writes `val ?? null` on ordinary saves.

## Consequences

- Close and rename can interleave without leaking registry entries.
- Failed loads never cost the user a draft or an open tab.
- Telemetry from workflow state anomalies stays groupable and free of user
  content.
- Schema changes must keep the object and null forms of `widgets_values`.
