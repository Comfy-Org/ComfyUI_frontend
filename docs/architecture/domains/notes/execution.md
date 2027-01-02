# Prompt execution state notes

Constraints that code in the `execution` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Validation errors

- Cloud queues prompts asynchronously, so validation errors arrive through `execution_error` rather than the HTTP response, either as relayed `node_errors` or as JSON embedded in `exception_message`; error handling must cover both paths.
- Account precondition errors open their own modal and stay out of the error panel.
- A value change or connection clears a slot's errors only when every one is in `SIMPLE_ERROR_TYPES`. A widget change (`clearSlotErrorsWithRangeCheck`) keeps a range error while the value still breaks the bound that error recorded; a connection (`clearSimpleNodeErrors`) skips that check.

## Job tracking

- `executionStore` treats the node that started last as the primary running node, because lazy switches stay `running` on older backends; start order is tracked per event, before frame coalescing.
- `executionStore` snapshots `shareId` and view mode at queue time, so later changes do not misattribute the job's completion.
- `executionStore` buffers statuses that arrive before `storeJob` in a FIFO-capped buffer, and drops late terminal events for closed workflows.
- A queued job's `nodeLookup` is built from the job's prompt, not from the live canvas, so the executing node's title and type stay correct after the user switches workflows or edits the graph.
- `MAX_SESSION_PATH_ENTRIES` (4000) bounds the job-to-session-workflow-path map at roughly 0.65 MB (a 32-character GUID key plus a path of about 50 characters per entry); the oldest entries are evicted first.

## Run and missing-resource error lifecycle

- `useErrorClearingHooks` installs error-clearing hooks per node, separately from the Vue render lifecycle, so errors also clear automatically in legacy canvas mode.
- Subgraph container errors are removed by the prefix `${execId}:`. The trailing colon stops `70` from matching `705`. Removal derives the full execution id from the graph the hook is installed on, and it listens to `node:before-removed` because that event also covers `graph.clear()`.
- `reconcileNodeErrorFlags` sets each flag once, so a flag never flips from true to false and back to true. Legacy nodes hide missing-resource flags while the Errors tab is hidden, because they have no per-widget highlighting. Missing-node placeholders stay flagged regardless.
- In candidate maps, `undefined` means there is no verdict yet, while `null` or `[]` is a verified empty result. When a candidate leaves, the validation errors it absorbed are retired by content. Missing-node retirement runs again after a load settles.
- For lifted targets inside a subgraph, the recorded bounds win. For the base target, the caller's live widget bounds win.
- `missingResourceAbsorption` matches promoted sources before the host-identity gate, because an interior error that was never lifted does not carry the host id. When the error names an input, equal values are not enough to match, so a sibling widget's blocking error with the same value stays red.
- `missingModelStore` and `missingMediaStore` keep their own state. `executionErrorStore` composes them only to compute aggregate flags.

## Node output previews

- `zOutputs` uses `.passthrough()` because custom nodes can output arbitrary keys (ADR-NODE-OUTPUTS-output-passthrough-for-extensible-nodes).
- `nodeOutputStore` stashes the previews of open but inactive workflows by path, and the stash owns the object URL's retain. A `b_preview` frame cannot be fetched again, so switching tabs must never revoke a preview that is still needed.
- When a workflow comes back, `nodeOutputStore` releases a stashed preview if its locator no longer resolves in the graph, or if a live preview already holds that locator.
- `replaceNodeOutputImages` drops `animated`, `video` and similar metadata, which describes the images it arrived with.
- `getPreviewFormatParam` belongs only on image URLs, because it forces the server to load the file as an image. `nodeOutputStore` checks for image outputs; `useVideoSourceUrl` appends it to file-widget video URLs without that check.

## Run error ownership

- `executionErrorStore` keys run errors by the producing workflow's path and root graph id, not by the graph on screen, so a background run's errors stay with their workflow, reappear when it comes back into view, and never mark the nodes of whichever workflow is visible. Every consumer has to resolve which workflow an error belongs to.
- `setActiveGraph(null)` detaches run errors, and every move dismisses the overlay.
- `clearRunErrors` leaves missing-model and missing-media state alone, because that state describes the loaded graph, not a run, and clearing it with run errors would hide missing models that still block the next run. Missing-resource stores clear through their own path, triggered by graph load and scans.
- `executionStore` files a job's run error under the workflow that ran it through `runErrorKeyForJob`, resolved before `resetExecutionState` drops the job entry; a job from a previous page load falls back to the polled workflow id.
- When the job's workflow path is unknown and its polled workflow id matches two open tabs (two copies of one graph share an id), or the job has no known workflow id, the run error is held per job in a bounded buffer and recorded only if the job's workflow resolves before eviction: it is never filed against the visible workflow, because errors would land on whichever tab is in front, and never against the first matching tab, because copy-paste tabs make the match arbitrary.
- Run-error attribution is deliberately stricter than frame delivery in ADR-EXECUTION-ROUTING-workflow-ownership-for-websocket-frames, whose `activeJobId` fallback may send an unresolvable frame to the tab in front, because a misplaced progress frame is transient while a misplaced error marks the wrong workflow's nodes and persists in the error panel. A user can therefore miss an error for an ambiguous job; revisit if an unattributed-error surface is built.
