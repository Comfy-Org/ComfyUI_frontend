# ADR-DIAGNOSTICS-GRAPH-diagnostics-are-addressed-by-root-graph: Diagnostics Are Addressed by Root Graph

Date: 2026-12-11

## Status

Proposed

## Context

Run errors, missing models, missing media, and missing nodes are facts about
one loaded workflow graph. They used to live in singleton stores plus an
`activeRunErrorKey` pointer. Loading, presenting, and renaming a workflow had
to move that pointer, and every operation that omitted the graph defaulted to
it. A response for a job queued from workflow A could be filed against
workflow B if B was on screen, and subgraph traversal read whichever root the
application exposed.

[ADR-ECS-entity-component-system](ECS-entity-component-system.md) and the `selectionStore`,
`executionOrderStore`, and `nodeDataStore` precedents already key per-graph
state by `RootGraphId` and resolve owner-local membership with
`OwningGraphId`.

[ADR-EXECUTION-ROUTING-workflow-ownership-for-websocket-frames](EXECUTION-ROUTING-workflow-ownership-for-websocket-frames.md)
decides which workflow owns a job's websocket frames. This ADR decides
where that workflow's diagnostics are filed once the owner is known.

## Decision

1. Diagnostic stores key authoritative state by the live root graph's
   `RootGraphId`. Every write names that ID. Writes whose meaning depends on
   topology, such as boundary-lifted slot clears, take the root `LGraph`.
   There is no selected graph and no default argument.

2. The key is the live graph ID, not the serialized workflow ID or a file
   path. Assigning a root graph an ID that another live root already holds is
   refused (`rekeyGraphId`, called by the `LGraph.id` setter), so a second live
   copy of one workflow file loads under a fresh UUID. The
   path prefix the old key carried is therefore unnecessary, and a rename
   moves nothing.

3. Asynchronous results resolve their owner from the job. A job whose
   workflow is loaded files under that workflow's live graph. A known
   workflow that is still open but has no live graph files under its
   serialized ID only when no live graph and no other open workflow holds
   that ID. A closed workflow's job, or any other job, is unattributable: its
   errors stay buffered or are dropped, never filed against the graph on
   screen.

4. Reads that walk topology go through one read-only projection per live root
   graph (`diagnosticsFor(rootGraph)`). The projection reads the graph's
   current ID on every evaluation, so a graph reconfigured under another ID
   never shows the previous ID's records. Constructing a projection starts no
   watchers. Owner-local queries take an `OwningGraphId`.

5. Effects have explicit graph lifetimes. Legacy `has_errors` flag sync runs
   per root graph from the first time that graph is viewed. Disposing a
   workflow's graph, or replacing an unowned app root, announces the release
   once. That release drops the graph's diagnostics, aborts its
   verifications, and stops its flag sync. Projections are held weakly by
   their graph, so a projection read after release cannot keep a released
   graph alive. Cleaning an
   unowned root for reuse drops its diagnostics but keeps its effects,
   because the same graph object stays on screen. Cleaning a workflow-owned
   root keeps its live ID, and so its run errors, until the next run replaces
   them. Cleaning any root aborts its verifications first. Switching views
   disposes nothing.

6. The error overlay is open or closed per root graph, in the workflow
   errors overlay store. Views show it only for the root they render, and
   leaving a root closes that root's overlay. Run errors from a background
   job and background resource verification are recorded but open neither
   the overlay nor the execution-error dialog. A submission response opens
   the overlay for the graph that queued it without closing the overlay on
   screen, so it shows when the user returns to that tab.

7. The canvas store owns which root graph is on screen
   (`canvasStore.rootGraph` and `rootGraphId`). The layer rule keeps
   `platform/` from importing the renderer, so platform modules that only
   need the displayed root read it through a read-only port
   (`platform/workflow/management/viewedRootGraph.ts`). The canvas store
   registers a getter there when it is created and withdraws it when its
   scope is disposed; the port stores no root of its own and reads stay
   reactive. Modules that show diagnostics read the root from the
   diagnostics projection (`viewedDiagnostics`).

8. The execution error store keeps the run-error records per root graph and
   their absorption by missing resources. The projection
   (`platform/execution/diagnostics/graphDiagnostics.ts`) and the widget and slot
   clearing policy (`platform/execution/diagnostics/nodeErrorClearing.ts`) are
   separate modules of the execution domain; the clearing policy is pure.

## Consequences

- A background job's errors stay with its workflow, and appear when the user
  returns to it.
- Diagnostics of an open workflow live as long as its graph. Closing the
  workflow releases them. Undo and in-place reloads keep the same graph
  object and its live ID: reloading a workflow-owned root restores the ID it
  held before cleaning, including a second live copy that loaded under a
  fresh UUID, so its run errors survive. Showing a retained graph again keeps its
  resource verdicts, because an interim empty write would read as "verified,
  nothing missing" and retire errors those resources absorbed.
- A workflow whose graph is not loaded cannot receive diagnostics under an
  ID that another live copy or open workflow holds. Those results are
  unattributed until the frontend gives unloaded workflows their own
  identity. A copy of the same file opened after the result was filed under
  the serialized ID cannot be told apart at record time, so it can show that
  result.
- Extension-facing `app.lastNodeErrors`, `app.lastExecutionError`, and the
  workspace API keep their shape. They read the root graph the app or canvas
  shows, by explicit ID.

## Alternatives Considered

- **Keep the pointer and add graph arguments.** A forwarding facade that still
  defaulted to the active graph would preserve the coordination problem.
- **Keep `path:graphId` keys.** Live IDs are already unique, and paths change
  on rename, so the path added bookkeeping without adding identity.
- **A generic registry of live graphs.** Diagnostics need only "find the live
  root with this ID", which open workflows and the app root answer directly.
