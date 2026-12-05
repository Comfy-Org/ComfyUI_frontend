# ADR-WORKFLOW-PERSISTENCE-0096: Tab pointers are per tab, drafts are per workspace

Date: 2026-12-05

## Status

Accepted

## Decision

Browser-local workflow persistence (`src/platform/workflow/persistence`) splits
state into two layers. Per-tab pointers (the active path and the open paths)
live in sessionStorage keyed by `api.clientId`, so two tabs on one workspace
keep separate tab sets. Drafts live in localStorage keyed by workspace and by
an 8-character FNV-1a hash of the path, chosen as a short, deterministic, fast
hash with good distribution, so every tab on a workspace sees the same draft.

Because sessionStorage is lost on browser restart, each tab pointer is also
copied to localStorage per workspace. A pointer read tries the current client
id, then searches by workspace (the client id changes after a reload), then
falls back to the localStorage copy when sessionStorage is empty.

## Considered Options

- Everything in localStorage: tabs would overwrite each other's open-tab sets.
- Everything in sessionStorage: a browser restart would lose drafts and tabs.

## Consequences

Two tabs on the same workspace share drafts and keep separate pointers while
each tab's sessionStorage lasts. A tab that falls back to the localStorage copy,
including after a browser restart, restores whichever tab wrote it last.
Independent recovery for concurrent tabs needs a change of persistence
ownership (see ADR-WORKFLOW-PERSISTENCE-0056).
