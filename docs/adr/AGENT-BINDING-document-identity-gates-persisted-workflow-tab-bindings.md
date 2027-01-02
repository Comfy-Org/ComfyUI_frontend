# ADR-AGENT-BINDING-document-identity-gates-persisted-workflow-tab-bindings: Document Identity Gates Persisted Workflow Tab Bindings

Date: 2026-09-19

## Status

Proposed

## Context

The agent panel remembers which editor tab belongs to which server-side
workflow in `agentWorkflowTabBindingStore`, persisted in `localStorage` as a
`workflowId -> tabPath` map so the sidebar stays attached to its workflow
across a reload or a browser restart. Restore recreates previously open drafts
from `localStorage` (`useWorkflowPersistenceV2.restoreWorkflowTabsState`), and
the binding store re-adopts any open tab whose path matches a stored record.

Every anonymous new tab gets the same default path (`createTemporary()` ->
`Unsaved Workflow.json`, suffixed only against every known workflow path in
`workflowLookup`, which a closed browser tab is not part of), and a
browser tab closed without the SPA's own cleanup never releases its record. A
brand-new tab that opens a fresh default draft therefore matches an abandoned
record by path alone, and the CRDT follower pulls another workflow's content
onto an empty canvas before the user asks for anything. From the store's point
of view "same draft, legitimately restored" and "unrelated new tab at a reused
path" are the same event.

Two candidate disambiguators were rejected after reading the restore path:

- A per-page-load nonce (the pattern `agentCrdtDocLifecycle.ts` uses for its
  doc-id cache) refuses every reload and restart by construction, which is the
  feature this store exists to provide.
- Tab identity (`api.clientId` mirrored into `window.name` and
  `sessionStorage`) fails the restart case: `readOpenPaths()` falls back to a
  `localStorage` pointer, so drafts are legitimately restored into a tab with
  no `clientId` continuity at all. It is also reset in a live tab by
  `api.resetSocket()` on an account switch while the workflow tabs stay open.

What every legitimate restore preserves, and every fresh tab lacks, is the
document itself: every fresh tab mints a workflow JSON `id` (the default,
blank and agent tab graphs carry none, so `ensureWorkflowId` always mints),
and every restore preserves the one in the persisted draft.

## Decision

A persisted binding is keyed by tab path and proven by document identity.

- The record becomes `{ tabPath, graphId, confirmedAt }` under a new key,
  `Comfy.Agent.WorkflowTabBindings.v2`. `graphId` is the bound tab's workflow
  JSON `id` at `bind()` time, `null` when the tab was not loaded.
- The legacy `Comfy.Agent.WorkflowTabBindings` map is migrated once, when the
  new key is absent: each string value becomes a record with that path, a
  `null` graph id and a fresh `confirmedAt`. The legacy key is left untouched.
  A rollback build then reads the same v1 map it wrote; had the objects been
  written under the old key, the shipped store would return them as paths and
  break ack adoption (`tabPathFor(...) === undefined`) and `workflowIdFor`'s
  string comparison. Bindings made while rolled back are not migrated
  afterwards.
- A tab may adopt a record only when its graph id is equivalent to the
  record's (`areWorkflowIdsEquivalent`, so a draft whose legacy non-UUID root
  id was re-minted on restore still matches through `legacyId`). A saved
  (non-temporary) workflow adopts by path alone only when the record predates
  ids or the tab's own id is not known yet; a temporary tab never does. A tab
  refused as a draft stays refused for that record while it is open, so
  saving it in place at the record's path (which is what re-targeting a draft
  named `Unsaved Workflow` does) cannot promote it to owner.
- Refusal is non-destructive. A record whose path is occupied by an unproven
  temporary tab does not resolve through `tabPathFor` / `workflowIdFor` while
  that tab is open, but it is neither adopted nor deleted, because it may
  belong to a tab that is still alive in another browser tab or to a draft a
  later boot will restore. Only the proven owner releases a record on close.
- A blocked record is invisible to `tabPathFor` but it is not unowned. Code
  that reads `tabPathFor(id) === undefined` as "nobody owns this id, adopt it"
  (the ack adoption predicates in `useAgentSession` and `AgentPanelRoot`)
  cannot tell the two apart. Those predicates are not changed by this
  decision; today the only way to reach them with a blocked id is a selected
  temporary target without a cloud id, and selection always saves a temporary
  first. The follow-up is a `hasBinding(id)` accessor on the store and
  `!hasBinding(id)` in both predicates.
- Records carry a `confirmedAt` TTL, re-stamped by `bind()` and by a proven
  adoption, and pruned at store creation. The TTL bounds dead records at
  never-reused paths; it is not the correctness gate. The initial value is 30
  days; the value itself is open and needs a product call, since nothing in
  the code fixes it.
- A record follows its verified owner across a rename. Save As on a draft and
  an in-place rename keep the same tab and change its path, so the watcher
  moves the record to the new path. It keeps the stored graph id when the tab
  has no readable one, and it uses the tab it already holds, because the path
  changes before the workflow lookup is re-keyed. Without this the record
  keeps the old path, no tab sits there after a reload, and the chat reports
  its workflow as gone (release QA C-164). All moves in one flush are worked
  out before any record changes. Like `bind()`, a move replaces another
  workflow's record at the new path. A tab whose readable id no longer matches
  the record's (it claimed the record unloaded, then loaded another document)
  does not move it. A rename of a tab that does not own the
  record moves nothing, and a closed owner has already released its record.
- Closing the tab of a saved file marks its record `closed` instead of dropping
  it. A chat that started in an unsaved workflow keeps the Agent draft's
  server id after the user saves that draft to a file, and the server has no
  path for that id, so without the record Chat History rebuilds the old draft
  next to the file and the file opens with a blank chat. A closed record
  resolves no tab: `tabPathFor` and `workflowIdFor` skip it. It is claimed
  again only by a tab at that path that holds the same document id, and Chat
  History opens the file only after reading that id from it. Drafts, Save As
  copies and records without a UUID still drop their record on close.
  Rejected: keeping the record live, because document sync and navigation read
  a live record as an open tab.
- A record follows its verified owner through Save As of a saved workflow.
  That Save As opens the copy in a new tab (new path, new graph id, and a new
  cloud id by name) and leaves the original tab open with its edits. The user
  carries on in the copy, so `workflowService` announces the fork after the
  copy is written and the record moves to the copy with `followsSaveAs`.
  Without this the copy opens with a blank chat and the chat stays on the
  original tab, which looks like an unsaved duplicate after a reload. While
  the marker is set, the resolver does not treat the record as stale for
  pointing the source's cloud id at a differently named tab, and the copy
  still resolves under its own cloud id. The next send binds the copy's own
  id, which replaces the record and clears the marker. The moved record only
  places the chat: `chatWorkflowFor` and restoration follow it, while
  `boundOrOpenWorkflowFor` (live document sync, run approval, agent job
  ownership, agent tab activation) keeps resolving the source id to the
  original tab by name, and a send uses the copy's own id or is refused as
  ambiguous, never the carried source id. The panel's retained send target
  moves to the copy with the record; moving only the record left the next
  send from the copy targeting the original, and tab follow cannot correct
  it because it returns early when the same chat is already open. While the
  chat stays on that Save As pair, the target follows whichever side is
  visible (back to the original, then to the copy again), and closing one
  side moves a target left on it to the other. A turn already running keeps
  its target until it settles, then the target follows the visible side.
  When the original starts another chat, the pair splits: the copy gets a
  record under its own id that names the chat it kept (`carriedChat`), and the
  original gets its id back. That chat's server row names the original until
  the copy sends, so restoring it goes to the copy first. Otherwise a reload
  would open the original and send the copy's next message there.
  Rejected: keeping the
  chat on the original (the user is no longer looking at it), and retargeting
  the server thread on Save As (no API for it today; FRONT-3405 tracks
  server-owned workflow identity).

The gate lives in the lookups, not only in the adoption watcher, because
navigation consumers (`TabLinkCard`, `useAgentTargetNavigation`) resolve
`tabPathFor` to a tab without consulting `matchesWorkflow`. The watcher
itself reads records ungated: the gated `workflowIdFor` returns `undefined`
for exactly the open, not-yet-proven draft the watcher is trying to adopt, so
a gated watcher would refuse every restore.

Alternatives considered and rejected: re-keying bindings on the graph id
instead of the path (every consumer thinks in paths, and an imported JSON file
can be opened twice with one id), narrowing the fix to the default path (every
`createTemporary(name)` path collides the same way), and deleting a record on
mismatch (would orphan a live tab's binding from an unrelated tab).

## Consequences

### Positive

- A fresh tab never inherits an abandoned workflow, without any dependence on
  `window.name`, `sessionStorage`, or websocket session identity, so the
  behaviour is the same in the browser, Electron and cloud.
- Reload, browser restart and duplicate-tab restore keep the sidebar bound,
  because the restored draft carries the id that proves the binding.
- Refusal cannot damage another live tab's binding.

### Negative

- Upgrade cost for a user with an open, bound, unsaved draft: the migrated
  record can never be claimed by that draft again. On the next boot the thread
  restores with `warnWorkflowUnavailable` ("target no longer available"), the
  thread's server-side pointer still names the old workflow, and the next
  message on that thread is posted without a `workflowId` or draft, so the
  agent edits the old workflow server-side while the canvas shows a document
  that is no longer attached to it; those edits surface only when an
  `agent_active_tab` opens a second tab. Re-targeting the draft saves it as a
  new cloud workflow and moves the thread pointer, orphaning the old workflow
  in the cloud list.
- The same warning toast appears, once per boot, for every user who abandoned
  a bound tab and comes back to a fresh default tab on the same thread. It is
  the correct store outcome, but it is user-visible; skipping it when the
  store reports a blocked record is a possible follow-up.
- A draft saved under the default name outside the agent's own re-targeting
  flow, then reloaded, is a saved workflow at a legacy record's path with no
  id to compare, and the legacy record re-attaches to it until the TTL or the
  next `bind()` at that path retires it. Records written by this build carry
  an id and are not affected.
- A restored draft that gets a new path suffix (a blank tab already occupied
  its path) loses its binding rather than being re-homed; the record now
  carries the id, so re-homing is a possible additive follow-up.
- Two tabs created from the same imported JSON share a graph id; a fresh
  import at a previously bound path re-attaches the old workflow. Accepted as
  the same document.
- Dead records linger for up to the TTL instead of being removed on sight.
- The `agent_active_tab` push for an unresolvable id still opens a new tab and
  subscribes it; this decision does not change that contract.

## Notes

The store-level, component-level and end-to-end reproductions live next to
the store, in `AgentPanelRoot.test.ts`, and in
`browser_tests/tests/agent/agentStaleWorkflowTabBinding.spec.ts`. Related:
[CRDT-FOLLOWER-in-app-agent-crdt-follower-and-distribution-resolved-boundaries](CRDT-FOLLOWER-in-app-agent-crdt-follower-and-distribution-resolved-boundaries.md)
(the follower this binding feeds) and
[AGENT-CONTEXT-separate-workflow-references-from-editor-tabs](AGENT-CONTEXT-separate-workflow-references-from-editor-tabs.md)
(editor tabs versus workflow references).

## Amendment (2026-09-28): Boot restoration feedback

[AGENT-HISTORY-wait-for-chat-and-workflow-readiness](AGENT-HISTORY-wait-for-chat-and-workflow-readiness.md)
changes the boot warning described under Negative consequences. A restoration
that cannot open its workflow now reports "Couldn’t open the target workflow."
A workflow absent from a successful Cloud listing shows an in-chat notice
instead of a toast.
