# Job queue notes

Constraints that code in the `job-queue` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Queue polling and job caching

- Queue polling reschedules after any queue update completes, whether polling or a WebSocket event triggered it, to avoid redundant requests.
- A `status` WebSocket frame is what refreshes the queue and history, so a mock that completes a job sends one after `execution_success`.
- Job output assets are cached only when the result is complete and non-empty: an empty list usually means the endpoint is unavailable or assets are not persisted yet, and caching it would pin the wrong answer until eviction.

## Job wire types

- Local `/api/jobs` sends explicit nulls where Cloud omits, so the `jobTypes.ts` count fields are nullable; `.int()` from `zJobEntry` is intentionally stricter than the old `z.number()`.
- The job assets envelope is lenient because the Cloud serialiser drops null fields and the pagination convention is unconfirmed; a missing field means "no more pages".
- A Jobs API execution error matches the WebSocket `execution_error` message except that `prompt_id`, `timestamp` and `executed` are optional, because stored and infrastructure-generated errors may lack them.
- `GET /api/jobs/{job_id}/assets` returns each output asset with its node context (`node_id`, `output_key`, `output_index`), matched to the job's execution outputs by content hash; the context is null when an asset matches no output entry.
- The server caps asset pages at 500 and the client caps page count; any failure returns what was gathered with `complete: false` so callers do not cache a truncated list.
