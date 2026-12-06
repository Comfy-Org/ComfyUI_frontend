# Workflow persistence notes

Constraints that code in the `workflow-persistence` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Storage keys

- Tab pointers are per tab in sessionStorage and drafts are per workspace in localStorage, with a localStorage copy of each pointer as the restart fallback (see ADR-WORKFLOW-PERSISTENCE-0096).
- `getWorkspaceId` and `currentWorkspaceId` read the workspace id from sessionStorage on every call and never cache it at module load, because the workspace auth store may not have written it when the module is first imported and operations after a workspace switch must use the new workspace. Any new workspace-dependent storage read must do the same.

## Startup restore

- `useWorkflowPersistenceV2` does not write tab state until it has been restored, so data from the wrong workspace cannot leak in during initialisation.
- GraphCanvas must call `restoreWorkflowTabsState` during startup when persistence is enabled.
- The blank canvas that startup opens for itself is not user work: its draft and pointer are dropped, or the next boot would restore it and report `restored`.
- `syncEntities` treats the `/api/userdata?dir=workflows` listing as authority, so paths it does not list drop out of `openWorkflowPaths` after a reload.

## Stored content

- A saved workflow whose stored content is JSON `null` must not become the change tracker's initial state, or every later capture throws (CLOUD-FRONTEND-PROD-2Z2 and siblings, 1.56.3/1.57.0).
