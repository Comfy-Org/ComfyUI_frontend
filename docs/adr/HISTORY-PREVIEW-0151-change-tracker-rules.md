# ADR-HISTORY-PREVIEW-0151: Change Tracker Rules

Date: 2026-12-05

## Status

Accepted

## Context

`ChangeTracker` drives undo and modified state. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- Node `flags` (including `skip_repeated_outputs`) affect only the editor and are excluded from modification comparison.
- `deactivate` must run while the workflow is still active; afterwards it is a no-op. It always stores viewport and outputs but captures canvas state only outside undo/redo to avoid corrupting history.

## Consequences

Callers switching workflows must deactivate before moving the active pointer.
