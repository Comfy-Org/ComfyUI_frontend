# ADR-AGENT-SESSION-turn-hydration-restoration-and-stop: Turn Hydration, Restoration, and Stop Semantics

Date: 2026-12-05

## Status

Accepted

## Context

`useAgentSession`, `agentConversationStore`, `AgentPanelRoot.vue`, the REST client and the event transport coordinate live turns, background turns, transcript hydration, ask cards and Stop against a cloud agent service whose behaviour this repository cannot see. A thread's turn can be live locally, stashed in the background, restored from a history snapshot, or still running on the server after the client lost it. The rules that keep a turn from being stranded "running" (Stop answered 409, Send never offered), and the server facts and client contracts that the browser specs under `browser_tests/tests/agent/` pin, lived in code comments in the sources, unit tests, specs and fixtures. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Hydration, recovery, and Stop

#### Hydration buffers (`useAgentSession`)

- Buffers live at page scope and are keyed by thread, because hydration outlives the panel, and several thread hydrates often overlap (`start()` plus a history pick).
- Frames for a thread whose hydrate is fetching are buffered: until the transcript installs a transport nothing can route them, and a lost `agent_message_done` leaves the restored turn running forever.
- A new hydrate claims an in-flight hydrate's frames when it is armed, not when the older one finishes, because the two GETs resolve in either order. Frames are moved, not copied, so they are not replayed twice.
- While a buffer's GET is pending, the mailbox TTL and the mailbox count cap are suspended; only the per-queue frame cap holds. `drainHydration` runs from `finally`, unregisters regardless of `stopped`, and parks frames for a successor under fresh bounds. A buffer reaching the mailbox a second time gets a fresh TTL.
- Replay is deferred through `ingest` so a frame still reaches the background turn it belongs to. Eviction drops non-terminal frames first. Only the buffer's own registration is ever deleted.
- A routable frame is delivered immediately, never withheld. A terminal frame is also retained, because `stop()` before transcript install would otherwise lose it; deltas are not retained because they would render twice.
- Routability is asked of `liveTurns()` as a whole, never re-derived from its parts.

#### Snapshot turns and Stop

- A turn restored from a transcript snapshot has no stream that will settle it. For such a turn, 404 or 409 on cancel retires it after a bounded re-read. For a turn this client started, neither status proves the run is over, so 409 is left to `handleMessageDone` and the prompt is handed back only on a terminal event (a delta after Stop means the turn is still live and would race the single-active-turn lock).
- A frame delivered to the active turn removes the snapshot mark.
- The reconcile re-read is time-bounded because the composer stays in `stopping` until it returns.

#### Sending

- Gateway 502/504 are treated as uncertain (the turn may be persisted). 500 is not: both handlers return 500 only before `StartTurn` persists.
- Ask answers are retried once after 300 ms on network failure or 5xx other than 501; the server re-drives the stored selection, so a resend cannot become a second choice. `ANSWER_ASK_TIMEOUT_MS` is a quarter of the shared 60 s deadline so one retry fits in it. An accepted answer waits 15 s for `agent_ask_resolved` before retiring the card.
- An unbound target tab must carry its draft, or the server mints an empty workflow and drops the canvas.
- `origin` pins workflow resolution to the tab that initiated the send, read after `prepare()`.
- Local turns refresh the credential on an interval; cloud does not need to.
- `rememberedWorkflowId` is page-scoped so a resumed turn keeps its binding across remount, and is cleared when no thread survives.
- The socket status source reports synchronously on subscribe, so the first `false` is not a drop.
- A refused workflow id is released by id, never by tab path, because the tab may have been rebound during the POST.
- Recovery jobs are floated; their errors are reported, aborts are expected.

#### Conversation store

- Settled transports still holding tool parts for canvas catch-up are kept in a set so `notifyCanvasCaughtUp` can reach them; a single slot let a later turn strand an earlier one. Messages are replaced by id. Aborts and `reset`/`hydrate` dispose transports instead, so stale timers cannot overwrite replaced content.
- Approval dedupe is per conversation: kept across remount, dropped on leaving the thread.
- Resuming a background turn settles an unmatched snapshot it replaces; row ids, persisted ids and `turn_id` differ, so the outcome must not depend on which coincide. Turns are matched by identity, never by user text. A snapshot owned by a stash is demoted and the pairing recorded in `demotedSnapshotByStash`, the only point where ownership is known.
- An `agent_active_tab` frame without `message_id` goes to the active slot when it names the displayed thread or no thread. For a background thread it reaches that thread's turn only when exactly one turn there is unsettled; otherwise it is dropped rather than guessed.
- A dropped `agent_ask` is reported to telemetry, not shown to the user.
- `liveTurnMessage` reads the mutable message, not the snapshot copy; `isApprovalShown` catches cards drawn by hydrate.
- Graph activity counts ignore node materializations whose turn id is no longer the open turn.
- The unwatched ask title hold (15 min) is a display cap, not the server's wait.

### Turn restoration and Stop reconciliation

**Server facts the client relies on.** The server does not notice a socket drop: it keeps running the turn and keeps the row `streaming`. An assistant row gets content only when it goes terminal, so a live turn has nothing to re-hydrate from. `StartTurn` writes a turn's user and assistant rows in one transaction, so a trailing row without an assistant sibling belongs to no started turn. A `streaming` row may outlive its worker, because the server reclaims orphans only on a boot at least `staleStreamingCutoff` later.

**Socket status.** A drop does not abort the turn locally. Recovery re-checks the server once on reconnect. `agentEventSource.onStatus` reports the current state synchronously on subscribe, so an initial `false` is a snapshot, not a transition, and must not abort a surviving turn.

**Restoration.** A `streaming` row restores a live turn. A later row of another started turn, or a later row of the same turn, retires it. A hydrated turn renders under its user-row turn id but is addressed on the wire by its assistant row id, so an outcome keeps the id its attempt was reported under. One multi-row turn has three different names: the stash's acknowledgement row, the newest row `pending` points at, and the transcript `turn_id`. A snapshot row that a resumed stash displaces is settled, but a newer local turn that took the slot across an await is never retired. Snapshot provenance expires when its turn settles. A still-streaming row belongs to the background stash that has kept taking its frames, not to the snapshot.

**Frames during hydration.** A terminal frame that arrives while a reopen is hydrating is buffered, not dropped. It goes to the hydrate that supersedes it, to the successor when the panel closes mid-fetch, or to a same-thread stash. `loadThread` discards stale responses but never aborts their requests, so stacked hydrates of one thread must not lose or duplicate a frame.

**Stop.** A 404 means the row is an orphan: a snapshot-restored turn settles. A turn this client started keeps its own stream and survives a 404, because Stop can arrive before the run's goroutine starts (the launch window). A 409 settles a snapshot-restored turn whose completion was never delivered. Once any live frame has reached a restored turn, stop failures leave it alone. A stop rejection must not settle a newer turn sent while it was in flight, and a reconciliation snapshot that a newer turn has outrun is discarded.

**Send gate.** The send gate is taken in `sendMessage` before `prepareWorkflow()` is awaited, and it is released however the POST settles.

### Turn, ask and binding contracts pinned by browser tests

#### Server facts the client relies on

- The service enforces a single active turn per thread. The assistant row stays `streaming` until the turn completes, fails or is cancelled, and posts return 409 until then. The service does not notice a dropped client socket and keeps sending the same `message_id` on the new socket.
- A turn parked on a run approval does not proceed until an answer is posted. A client that drops the `agent_ask` frame leaves the user stuck with no error. The persisted row carries `pending_ask`, so recovery re-reads it on every poll and must recognise an ask already on screen. `agent_ask_resolved` is the canonical resolution.
- Run approval is answered over REST, and the agent's `run` tool submits the job server-side. The browser never POSTs `/api/prompt` for it and first learns of the job from the queue. `GET /api/jobs/{id}` returns the submitted `/api/prompt` body verbatim, which is all "open as workflow" can rebuild from.
- `getMessages` returns each message row's `content` verbatim, including `attachment_refs` and `tool_calls`. Transcript hydration rebuilds attachments and tool-call parts from it.
- Cloud lists workflows 100 per `offset` page with no cursor. A tab listed past the first page must still open its chat.
- The agent restart report and ComfyUI's reconnect travel on different sockets, and the page must recover in either order.

#### Client contracts

- The client drops frames pushed before `activeTurnId` is set, with no retry. Stop renders from `isSending`, so Stop does not mean the turn was acknowledged.
- `answerAsk` refuses to POST without `activeTurnId`, so recovery restores both the card and the turn identity.
- No code path may approve a run on the user's behalf, whatever the stored preference says.
- A REST 403 report is deduplicated per session.
- A successful tool call that can mutate the canvas has its displayed state held at `streaming` until the canvas catches up (`canvasConfirmation` and `notifyCanvasCaughtUp`), bounded by `STALE_AFTER_MS`. Failed and non-mutating calls settle at once (AGENT-TRANSPORT-agent-socket-identity-and-tool-call-settlement). This mirrors the doc lifecycle's catch-up probe but is a separate signal. A catch-up that arrives before the terminal frame must not strand the row.
- While a REST-rebuilt turn has no parts, the live row shows `thinking`. A resumed turn with parts shows `working`.
- The turn's `draft` is the agent's only picture of the canvas for its first read, so it must match what the user sees.
- A selected tab with no cloud id is sent as `current_tab_unbound` with its draft, so the server mints a workflow for that tab instead of falling back to the thread's previous one. On any viewport, the agent follows the tab on screen and never silently retargets to another saved workflow.
- A selection posts `workflow_id` with `node_ids`, because the backend would otherwise guess the owner.
- The persisted tab-binding store refuses to give an abandoned tab's workflow to a brand-new default-path tab. Reattachment after navigation is explicit (PR #16849), not an automatic restore.
- The panel claims the minimap's agent decoration layer while mounted and releases it on unmount.
- The composer handles Escape globally through `keybindingService`, because after a pointer click on Send, Chrome leaves focus on the button and Safari and Firefox leave it on `<body>`.
- The composer's chip selector escapes quotes and backslashes in filenames. The control-character branch stays for CSS-string conformance, although Chromium accepts raw control characters.
- The consent dialog closes through `closeDialog`, which fires `onClose` once. `closeWith` settles the accepted outcome before closing, so the close it performs does not also record a dismissal. Closing the panel before a late startup consent offer arrives counts as the user's answer for that launch.

## Consequences

- Any change to hydration, stash/resume, or Stop must keep the "no turn stuck running" guarantee. These rules are the reference when a test in this area fails.
- Each path that ends a turn must say which identity it settles. Removing any buffering or identity check brings back the stranded-turn state.
- Session changes must keep these contracts and the specs that pin them. If the service changes any of the server facts above, update this record and the matching fake servers in `browser_tests/fixtures/` together.
