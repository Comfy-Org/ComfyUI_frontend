# Workflow persistence notes

Constraints that code in the `workflow-persistence` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Storage keys

- Tab pointers (active path and open paths) are per tab in sessionStorage keyed by client id and drafts are per workspace in localStorage, with a workspace-keyed localStorage copy of each pointer as the restart fallback (see ADR-WORKFLOW-PERSISTENCE-tab-pointers-are-per-tab-drafts-are-per-workspace).
- `getWorkspaceId` and `currentWorkspaceId` read the workspace id from sessionStorage on every call and never cache it at module load, because the workspace auth store may not have written it when the module is first imported and operations after a workspace switch must use the new workspace. Any new workspace-dependent storage read must do the same.

## Startup restore

- `useWorkflowPersistenceV2` does not write tab state until it has been restored, so data from the wrong workspace cannot leak in during initialisation.
- GraphCanvas must call `restoreWorkflowTabsState` during startup when persistence is enabled.
- The blank canvas that startup opens for itself is not user work: its draft and pointer are dropped, or the next boot would restore it and report `restored`.
- `syncEntities` treats the `/api/userdata?dir=workflows` listing as authority, so paths it does not list drop out of `openWorkflowPaths` after a reload.

## Stored content

- A saved workflow whose stored content is JSON `null` must not become the change tracker's initial state, or every later capture throws (CLOUD-FRONTEND-PROD-2Z2 and siblings, 1.56.3/1.57.0).

## Drafts

- A draft payload's `updatedAt` is when the workflow content was last written and alone decides draft freshness against the file's last-modified time; an index entry's `updatedAt` is metadata only, and the index's own `updatedAt` also moves on LRU-only touches. A rename re-points the index entry to the new path and keeps the payload and its timestamp unchanged.
- `MAX_DRAFTS` is only the default limit of `upsertEntry`; the draft store saves with an unbounded limit, so it never evicts drafts by count.
