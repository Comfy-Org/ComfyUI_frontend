# ADR-WORKFLOW-PERSISTENCE-two-layer-draft-and-tab-pointer-storage: Two-Layer Draft and Tab Pointer Storage

Date: 2026-12-05

## Status

Accepted

## Context

Drafts and open tabs must survive reloads, browser restarts and workspace
switches without leaking between tabs or workspaces. These records were moved
out of code comments when the repository adopted a no-comments policy.

## Decision

### Storage layers (`draftTypes`, `storageKeys`)

Per-tab pointers (active path, open paths) live in sessionStorage keyed by
`api.clientId`. Drafts live in localStorage keyed by workspace and by an
8-character FNV-1a hash of the path; FNV-1a was chosen as a short,
deterministic, fast hash with good distribution. Each tab pointer is also
copied to localStorage per workspace, because sessionStorage is lost on
browser restart.

### Pointer reads (`readActivePath`, `readOpenPaths`)

A read first tries the current client id, then the previous client id's key,
then searches by workspace because the client id changes after a reload. With
several valid pointers in one workspace, the previous client's key decides
which tab is restored. Last, a read falls back to the localStorage
copy when sessionStorage is empty.

### Workspace id is read fresh (`getWorkspaceId`, `currentWorkspaceId`)

The workspace id is read from sessionStorage on every call, never cached at
module load. The workspace auth store may not have written it yet when the
module is first imported, and operations after a workspace switch must use
the new workspace.

### Startup (`useWorkflowPersistenceV2`)

Tab state is not written until it has been restored, so data from the wrong
workspace cannot leak in during initialisation. `restoreWorkflowTabsState`
must be called by GraphCanvas during startup when persistence is enabled. The
blank canvas startup opens for itself is not user work: its draft and pointer
are dropped, or the next boot would restore it and report `restored`.

### `payloadByteSize`

The size estimate hard-codes `updatedAt: 0`; the missing bytes are noise next
to the kilobyte-scale payload the telemetry measures.

## Consequences

- Two tabs on the same workspace share drafts and keep separate pointers while each tab's sessionStorage pointers last. A tab that falls back to the localStorage copy restores whichever tab wrote it last.
- A browser restart restores the last written tab state.
- Any new storage read that depends on the workspace must read it fresh.
