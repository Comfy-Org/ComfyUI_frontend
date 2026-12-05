# ADR-WORKFLOW-0110: Workflow Lifecycle, Model Boundaries, Draft Persistence and Legacy Metadata

Date: 2026-12-05

## Status

Accepted

## Context

Opening, closing and saving workflows races with renames, superseded opens
and failed graph loads, and the workflow model must stay independent of the
canvas runtime. Drafts and open tabs must survive reloads, browser restarts
and workspace switches without leaking between tabs or workspaces. Workflow
extraction from video files must keep supporting older VideoHelperSuite
output. These decisions were recovered from code comments in the comment
purge.

The default workflow carrying no document identity is recorded in
ADR-DEFAULT-WORKFLOW-0050. Folder links (`?workflows=<folder>`) are recorded
in ADR-WORKFLOW-LINKS-0053. The accepted forms of `widgets_values` in the
workflow schema are recorded in ADR-GRAPH-SERIALIZATION-0096.

## Decision

### Open, close and save

#### Close registry (`workflowService`)

`closingWorkflowCounts` is keyed by the raw workflow object, not its path. A
rename during a close mutates `workflow.path` in place, so a path key would
strand the original path as "closing" forever. `closeWorkflow` captures the
path once, at the start, for the same reason.

#### Close failure handling (`closeWorkflow`)

Only an explicit `false` from the replacement or default load aborts the
close, because `app.loadGraphData` reports a configure failure by showing its
own dialog and resolving `false`; it never rejects for that case. A rejection
still propagates. The draft is removed only after the store close has
happened, so a tab that failed to close keeps its draft.

#### Superseded opens (`discardSupersededLoad`)

A superseded open leaves the workflow as it found it. A saved file drops what
it fetched, including a draft's modified mark, so a later save cannot write an
empty graph. A temporary workflow has no remote copy to refetch, so it keeps
its content, as closing it does.

#### Saving requires an active state (`requireActiveStateForSave`)

An unloaded workflow has no active state, and `JSON.stringify(null)` would
overwrite the stored file with `null`, so saving refuses it.

#### Restored tabs (`tabsRestored`)

Until startup has restored the previous session's tabs, including drafts
recreated from local storage, a workflow with no open tab may simply not be
restored yet. Code that treats "not open" as "closed" must wait for this flag.

### Workflow model boundaries (`comfyWorkflow`)

`WorkflowChangeTracker` and `WorkflowRuntime` are interfaces declared in the
workflow model and implemented elsewhere (`ChangeTracker`, the draft store,
settings), registered by the workflow store. This keeps `comfyWorkflow.ts`
free of imports from the canvas runtime, draft persistence and settings.

### State anomaly reports (`reportWorkflowStateAnomaly`)

Call sites recover locally from unexpected in-memory state; the report only
makes the occurrence visible. The message is static because telemetry groups
on it. Context carries only booleans and enum-like strings, never workflow
names, paths or content. Reports are deduplicated per call site and workflow.

### Draft and tab pointer storage

#### Storage layers (`draftTypes`, `storageKeys`)

Per-tab pointers (active path, open paths) live in sessionStorage keyed by
`api.clientId`. Drafts live in localStorage keyed by workspace and by an
8-character FNV-1a hash of the path; FNV-1a was chosen as a short,
deterministic, fast hash with good distribution. Each tab pointer is also
copied to localStorage per workspace, because sessionStorage is lost on
browser restart.

#### Pointer reads (`readActivePath`, `readOpenPaths`)

A read first tries the current client id, then searches by workspace because
the client id changes after a reload, then falls back to the localStorage
copy when sessionStorage is empty.

#### Workspace id is read fresh (`getWorkspaceId`, `currentWorkspaceId`)

The workspace id is read from sessionStorage on every call, never cached at
module load. The workspace auth store may not have written it yet when the
module is first imported, and operations after a workspace switch must use
the new workspace.

#### Startup (`useWorkflowPersistenceV2`)

Tab state is not written until it has been restored, so data from the wrong
workspace cannot leak in during initialisation. `restoreWorkflowTabsState`
must be called by GraphCanvas during startup when persistence is enabled. The
blank canvas startup opens for itself is not user work: its draft and pointer
are dropped, or the next boot would restore it and report `restored`.

### Legacy embedded video metadata

Files without a `keys` box can still carry classic `ilst` items such as
`©cmt`. VideoHelperSuite before January 2026 stored the whole metadata dict as
one JSON `comment`, with `prompt` itself a JSON string; it is used only when
the file has no own workflow/prompt keys.

## Consequences

- Close and rename can interleave without leaking registry entries.
- Failed loads never cost the user a draft or an open tab.
- Telemetry from workflow state anomalies stays groupable and free of user
  content.
- Two tabs on the same workspace share drafts and keep separate pointers while
  each tab's sessionStorage pointers last. A tab that falls back to the
  localStorage copy restores whichever tab wrote it last.
- A browser restart restores the last written tab state.
- Any new storage read that depends on the workspace must read it fresh.
- Older videos keep loading their workflows.
