# Backend tasks notes

Constraints that code in the `tasks` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Task service

- `taskService` never includes the response body in cancellation errors, because the message reaches a toast and telemetry and a 5xx body is usually an HTML page or stack trace.
- `TaskResponse.result` stays an opaque record and each caller parses its own task type's result; narrowing it on the shared response would make `getTask` reject every other task type and silently disable their reconciliation.
- `cancelTask` returns `cancelling` when the backend accepted the cancel and will report a terminal status, `missing` on a 404 and `not-cancellable` on a 409; `assetDownloadStore` waits for a terminal status only after `cancelling` and re-reads the task otherwise.
- `getTask` fails with `TaskNotFoundError` only on a 404, which proves the task row is gone; `assetDownloadStore` and `assetExportStore` tell it apart from transient failures to stop tracking a task that will never reach a terminal status.
