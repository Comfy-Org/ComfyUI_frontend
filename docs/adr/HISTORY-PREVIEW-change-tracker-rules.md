# ADR-HISTORY-PREVIEW-change-tracker-rules: Change Tracker Rules

Date: 2026-12-05

## Status

Accepted

## Context

`ChangeTracker` drives undo and modified state. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- Node `flags` (including `skip_repeated_outputs`) affect only the editor and are excluded from the auto-queue comparison (`getExecutionGraphState`). The modified-state comparison (`graphEqual`) still compares them, so a flags-only change marks the workflow modified.
- `deactivate` must run while the workflow is still active; afterwards it is a no-op. It always stores outputs, and stores the viewport unless the graph has a pending camera, but captures canvas state only outside undo/redo to avoid corrupting history.

## Consequences

Callers switching workflows must deactivate before moving the active pointer.
