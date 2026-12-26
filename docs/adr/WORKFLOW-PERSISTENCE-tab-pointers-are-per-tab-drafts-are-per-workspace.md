# ADR-WORKFLOW-PERSISTENCE-tab-pointers-are-per-tab-drafts-are-per-workspace: Tab pointers are per tab, drafts are per workspace

Date: 2026-12-05

## Status

Accepted

## Decision

Browser-local workflow persistence (`src/platform/workflow/persistence`) splits
state into two layers. Per-tab pointers (the active path and the open paths)
live in sessionStorage keyed by `api.clientId`, so two tabs on one workspace
keep separate tab sets. Drafts live in localStorage keyed by workspace and by
an 8-character FNV-1a hash of the path, chosen as a short, deterministic, fast
hash with good distribution. The hash is not a unique identity: when another
path already holds that slot, `resolveDraftKey` keys the draft by hash and path,
plus a numeric suffix if needed. Every tab on a workspace reads the same stored
drafts. Draft payloads are always read from storage, but a tab's cached draft
index (which entries exist, their name and temporary flag) does not refresh
when another tab writes; only a fresh read (`getDraft(path, { fresh: true })`)
sees an entry another tab added, or its current metadata, after the cache
loaded.

Because sessionStorage is lost on browser restart, each tab pointer is also
copied to localStorage per workspace. A pointer read tries the current client
id, then the previous client id's key, then searches by workspace (the client
id changes after a reload); with several valid pointers in one workspace, the
previous client's key decides which tab is restored. Last, it falls back to
the localStorage copy when sessionStorage is empty.

## Considered Options

- Everything in localStorage: tabs would overwrite each other's open-tab sets.
- Everything in sessionStorage: a browser restart would lose drafts and tabs.

## Consequences

Two tabs on the same workspace share drafts and keep separate pointers while
each tab's sessionStorage lasts. A tab that falls back to the localStorage copy,
including after a browser restart, restores whichever tab wrote it last.
Independent recovery for concurrent tabs needs a change of persistence
ownership (see ADR-WORKFLOW-PERSISTENCE-recoverability-based-unload-warning).
