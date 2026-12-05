# ADR-ASSETS-TASKS-0100: Reconciling Asset Download and Export Tasks

Date: 2026-12-05

## Status

Accepted

## Context

Model downloads and asset exports run as backend tasks reported over
WebSocket and readable through `/tasks/{id}`. The socket is not a reliable
terminal signal. These records were moved out of code comments when the
repository adopted a no-comments policy.

## Decision

- **`failed` is recoverable, `completed` is authoritative**: cloud's
  `HandleDownloadFile` can broadcast `failed` for a retryable error before
  asynq retries and the task later completes. The store
  keeps `failed` recheckable and lets a later `completed` replace it, and
  `useUploadModelWizard` keeps watching after `failed` or `cancelled` for the
  same reason.
- **Bounded cancellation**: `cancellation_pending` is not finished, so the
  dialog withholds Close. Reconciliation attempts are capped
  (`MAX_CANCELLATION_RECONCILE_ATTEMPTS`) and then yield a dismissible
  `cancellation_unconfirmed`, so a backend that accepts DELETE and never
  reports cannot pin the toast open. `finalizeCancellation` leaves `cancelled`
  replaceable by a later `completed` and drops stale errors.
- **404 semantics**: a 404 from `GET /tasks/{id}` is authoritative (the row is
  gone) and settles a pending cancellation; other lookup failures are
  transient and do not consume the bound. A 404 from DELETE may mean the
  route is missing, so the task is re-read before settling. A refused cancel
  re-reads the task so the row shows its real status.
- **Unparseable results**: task status is trusted even when an older backend
  returns a result shape the parser rejects; fields learned from the socket
  are kept so the row settles instead of polling forever.
- **Exports**: `DELETE /tasks/{id}` is task-type agnostic, so `cancelled` is a
  finished export status even without a cancel control. Completion is final
  even if fetching the signed URL failed; late progress or cancellation frames
  cannot revive polling. A poll result is discarded if the export entry was
  replaced, which prevents a dismissed export from being re-inserted and
  downloaded twice.
- **Tests keep `taskService` parsing real** because narrowing the shared
  `/tasks` `result` to one task type's shape is the defect they guard.

## Consequences

Rows always reach a dismissible state, retried tasks still report success,
and exports download once. Whether a failed-then-completed download counts
as active remains an open product question (tracked separately).
