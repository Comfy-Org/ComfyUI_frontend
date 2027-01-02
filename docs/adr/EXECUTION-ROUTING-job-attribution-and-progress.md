# ADR-EXECUTION-ROUTING-job-attribution-and-progress: Job Attribution and Progress

Date: 2026-12-05

## Status

Accepted

## Context

`executionStore` attributes jobs and their errors to workflows. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

- `shareId` and view mode are snapshotted at queue time so later changes do not misattribute completion.
- The primary running node is the one that started last, because lazy switches stay `running` on older backends. Start order is tracked per event before frame coalescing and is not reactive.
- Statuses arriving before `storeJob` are buffered FIFO-capped; late terminal events for closed workflows are dropped.
- `runErrorKeyForJob` falls back to the polled workflow id for jobs from previous page loads; an ambiguous match (two open copies of one graph) or unknown job records nothing rather than the visible workflow. The key is resolved before `resetExecutionState` drops the job entry.
- Cloud wraps validation errors in `exception_message`; account precondition errors open their own modal and stay out of the error panel.

## Consequences

Errors and status land on the workflow that ran, never the one on screen by default.
