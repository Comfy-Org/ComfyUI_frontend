# ADR-AGENT-SESSION-0080: Agent Turn Lifecycle: Wire Contracts, Sends, Hydration, Asks, and Stop

Date: 2026-12-05

## Status

Accepted

## Context

`useAgentSession`, `agentConversationStore`, `AgentPanelRoot.vue`, the REST client and schemas, the event source and transport, `agentTranscript.ts`, the workflow resolver, and the run-mode and send-gate stores coordinate live turns, background turns, transcript hydration, approval cards and Stop against a cloud agent service whose behaviour this repository cannot see. A thread's turn can be live locally, stashed in the background, restored from a history snapshot, or still running on the server after the client lost it. The rules here keep a turn from being stranded "running" (Stop answered 409, Send never offered), keep edits out of the wrong workflow, and record the server facts the browser specs under `browser_tests/tests/agent/` pin.

These decisions were recovered from code comments in the comment purge. Turn attribution across awaits is ADR-AGENT-SESSION-0028; persisted tab bindings are ADR-AGENT-BINDING-0035; target commitment is ADR-AGENT-TARGET-0037.

## Decision

### Server facts the client relies on

- The service enforces a single active turn per thread. The assistant row stays `streaming` until the turn completes, fails or is cancelled, and posts return 409 until then.
- The server does not notice a dropped client socket. It keeps running the turn, keeps the row `streaming`, and keeps sending the same `message_id` on the new socket.
- An assistant row gets content only when it goes terminal, so a live turn has nothing to re-hydrate from.
- `StartTurn` writes a turn's user and assistant rows in one transaction, so a trailing row without an assistant sibling belongs to no started turn.
- A `streaming` row may outlive its worker, because the server reclaims orphans only on a boot at least `staleStreamingCutoff` later.
- A turn parked on a run approval does not proceed until an answer is posted. A client that drops the `agent_ask` frame leaves the user stuck with no error. The persisted row carries `pending_ask`, so recovery re-reads it on every poll and must recognise an ask already on screen. `agent_ask_resolved` is the canonical resolution.
- Run approval is answered over REST, and the agent's `run` tool submits the job server-side. The browser never POSTs `/api/prompt` for it and first learns of the job from the queue. `GET /api/jobs/{id}` returns the submitted `/api/prompt` body verbatim, which is all "open as workflow" can rebuild from.
- `getMessages` returns each row's `content` verbatim, including `attachment_refs` and `tool_calls`; transcript hydration rebuilds attachments and tool-call parts from it.
- The agent restart report and ComfyUI's `/ws` reconnect travel on different sockets and arrive in either order. Every ComfyUI reconnect within a ten-minute window after a restart report refreshes node definitions; an unrelated reconnect in the window also refreshes, which is harmless.

### REST and schema wire contracts

- **Skill names** are display-only and clamped, not rejected, so one long name cannot drop a frame or a transcript.
- **`zTurnInProgressError`**: `type: 'TURN_IN_PROGRESS'` is the discriminator (cancel and answer 409s carry no `type`); both ids are optional because the server resolves them best-effort.
- **`DraftSnapshot`** carries no version: `workflow_draft.version` is a projection-cache counter, not a concurrency token.
- **`currentTabUnbound`**: a selected tab with no cloud id is sent as unbound, not as "no tab", with its draft, even on an existing thread. The server then mints a workflow for that tab instead of reusing the thread's previous one; an empty mint would drop what is on the canvas. On any viewport the agent follows the tab on screen and never silently retargets to another saved workflow.
- **The turn `draft`** is the agent's only picture of the canvas for its first read, so it must match what the user sees.
- **`clientMessageId`** is echoed onto `agent_turn_started` so a sent message can be joined to its turn; absence is a gap in analytics, never a failed send.
- **`client_id`** is this tab's ComfyUI socket id. ComfyUI sends a prompt's execution events only to the socket that submitted it, so every agent-started run carries it or its progress and outputs never reach this canvas.
- **`Retry-After` HTTP-date** is parsed by hand to RFC 9110, because `Date.parse` accepts non-grammar inputs and is engine-dependent.
- **Cloud workflow listing**: Cloud lists 100 per `offset` page with no cursor, no snapshot and no stable sort, so a workflow created or deleted during a walk shifts later rows. Each page re-reads the previous last row and reports any shift as `offset_shifted`. A listing claims `complete` only when the walk reached a page that said so and could not have skipped a row; callers treat `complete` as proof that a workflow is gone or a name is unique, and code that infers absence must check it. Auth or parse failures on any page fail the whole listing; a later page failure keeps earlier pages only for transient errors (network, 5xx). A tab listed past the first page must still open its chat.
- **`getCloudWorkflow`** tells drafts from deletions: Cloud's `GetByID` excludes soft-deleted rows but, unlike `List`, keeps version-less drafts, which read `latest_version: 0`.

### Cloud workflow resolution

- A cloud list walk superseded by a newer refresh reports the newer outcome; after dispose it settles as `incomplete` so it never waits on itself.
- A send joins a running walk that still covers its tabs (recent, no refusals since, same saved tabs) instead of restarting it, because restarting a long library walk can exceed the pre-send wait.
- A binding is stale when the index names a different saved workflow than the bound tab and the tab's name resolves to another id; using it would write edits into the wrong graph.
- Only a 404 proves deletion; a 403 can come from auth middleware.
- Only the workflow-scoped "not found or access denied" refusal releases a binding; a thread-scoped refusal names another resource. A refused id is released by workflow id, never by tab path, and is also removed from the name-derived cloud index, because `cloudIdFor` reads the index before the binding store and refresh errors are swallowed.
- Server-minted documents fill the canvas through the CRDT follower. Activation and server-side minting never load, save, or adopt the canvas directly.
- `rememberedWorkflowId` is page-scoped so a resumed turn keeps its binding across remount, and is cleared when no thread survives.

### Send gate and run-mode ordering

The server pins a turn's run mode when the turn POST arrives, not when the user pressed Send. The composer clears on the click, but the POST waits on the cloud-workflow refresh, so a mode change written while a message is in flight could reach the server first and re-authorize a turn the user had already sent.

- **The gate tracks requests, not drafts.** `useAgentSendGateStore` counts messages on their way to the server. The hold is taken in `sendMessage` before `prepareWorkflow()` is awaited and released however the POST settles. It is keyed on the send because New Chat and thread switches (`newChat`, `loadThread`) clear the submission and stash the turn, which keeps running and spending while its POST continues.
- **The gate has a backstop.** A send is bounded only up to its response headers, so a stalled body could hold the gate for the page's lifetime. `begin()` returns a single-use release that also fires after `MAX_HOLD_MS`. Once headers arrived the server has pinned the mode, so releasing on a stalled body is safe. Steps before the first response timer, `getAuthHeader()` among them, have no deadline of their own and are covered by a budget inside `MAX_HOLD_MS`, not a bound. `MAX_HOLD_MS` is derived from the same `api.ts` timeouts as the request window (a hand-summed value once fell below its own window); the derivation is the guard, so no test compares the two values.
- **Run-mode saves wait behind the gate**, only when `isSending`, because an extra microtask would let a second save supersede the first before its PUT. There is no separate timeout, which would reject the user's change. After waking, the save checks the revision so two parked saves do not race; of two picks parked on one hold, only the latest is sent. The pick is not applied optimistically: the control shows the saved value with its own spinner.
- **A held save is not undone by a load.** A parked save does not bump `saveRevision` again while it waits, so a load applies only if both the save revision and the applied revision are unchanged.
- The ordering does not cover the first-send consent wait (before the hold), a send whose pre-timer steps are still pending at the backstop, a send that fails client-side with a headers timeout or network error (the server may already have queued it), or writes from another tab. Anything that must not overtake a sent message must use the send gate.

### Sending

- Gateway 502/504 on the turn POST are uncertain (the turn may be persisted). 500 is not: both handlers return 500 only before `StartTurn` persists.
- Local turns refresh the credential on an interval; cloud does not need to.
- The client drops frames pushed before `activeTurnId` is set, with no retry. Stop renders from `isSending`, so Stop does not mean the turn was acknowledged.

### Agent socket, identity lookup, and owner handoff

- **Socket status.** A drop does not abort the turn locally; recovery re-checks the server once on reconnect. `agentEventSource.onStatus` reports the current state synchronously on subscribe, so an initial `false` is a snapshot, not a transition, and must not abort a surviving turn.
- **Connect latch.** A stale auth read (generation changed) leaves the `connecting` latch alone. The latch is released after the auth read returns, because the rest up to `open()` is synchronous; releasing earlier allowed a second read and an orphaned socket. An unreadable credential is retried on backoff. Only a connection that lasted `maxReconnectDelayMs` resets the backoff. `disconnect()` clears the latch so a hung auth read cannot block future connects.
- **Identity lookup (`agentIdentity`).** The report budget equals `MAX_ATTEMPTS` and is separate from the attempt budget, which resets on every socket reopen. Terminal failures (401/403/404) always report. After the budget, one "still failing" marker distinguishes long flapping from a single cycle; `totalFailures` resets only on `reset()`. Backoff must keep growing under flapping and reporting must stay bounded.
- **Owner handoff.** The local agent server moves ownership only when a request carries the new credential and the previous owner's (`authority.go`, `HandOff`). The previous credential is overwritten everywhere by the time a `credential_not_owner` refusal arrives, so it is captured at identity change (`captureOutgoingCredentialForHandoff`, from `peekLastAgentCredential`) and held in a mailbox. Taking it clears the mailbox so only one racing refusal retries. If the handoff is refused no retry can help; restarting ComfyUI is the only route (`AgentOwnerHandoffFailedError`).

### Hydration buffers

- Buffers live at page scope, keyed by thread, because hydration outlives the panel and several hydrates often overlap (`start()` plus a history pick).
- Frames for a thread whose hydrate is fetching are buffered: until the transcript installs a transport nothing can route them, and a lost `agent_message_done` leaves the restored turn running forever. A terminal frame that arrives while a reopen is hydrating goes to the hydrate that supersedes it, to the successor when the panel closes mid-fetch, or to a same-thread stash.
- A new hydrate claims an in-flight hydrate's frames when it is armed, not when the older one finishes, because the GETs resolve in either order. Frames are moved, not copied. `loadThread` discards stale responses but never aborts their requests, so stacked hydrates of one thread must not lose or duplicate a frame.
- While a buffer's GET is pending, the mailbox TTL and count cap are suspended; only the per-queue frame cap holds. `drainHydration` runs from `finally`, unregisters regardless of `stopped`, and parks frames for a successor under fresh bounds; a buffer reaching the mailbox again gets a fresh TTL.
- Replay is deferred through `ingest` so a frame still reaches the background turn it belongs to. Eviction drops non-terminal frames first. Only the buffer's own registration is ever deleted.
- A routable frame is delivered immediately. A terminal frame is also retained, because `stop()` before transcript install would otherwise lose it; deltas are not retained because they would render twice.
- Routability is asked of `liveTurns()` as a whole, never re-derived from its parts.

### Transcript restore

Transcript restore must never produce a part or card that nothing can settle.

- On a restored row, `pending`/`running` tool calls are clamped to `done`. Only the live row keeps `streaming`. A live-row entry without a `tool_call_id` is dropped, because the later live frame is keyed by the real id and could never settle it.
- Tool calls are deduped across all assistant rows of a turn, keeping the first position. A later terminal status replaces an earlier non-terminal one for the same call; an unknown status counts as terminal so the dedupe never overwrites it.
- `settleLiveMessage`: a row that will not get a transport has running tool calls clamped and open `runApproval` asks removed, so no enabled card posts to an inactive turn.
- `liveTranscriptTurn`: only the newest turn's newest assistant row can be live; an older `streaming` row is a stale write.
- While a REST-rebuilt turn has no parts, the live row shows `thinking`; a resumed turn with parts shows `working`.

### Restoration and turn identity

- A `streaming` row restores a live turn. A later row of another started turn, or a later row of the same turn, retires it.
- A hydrated turn renders under its user-row turn id but is addressed on the wire by its assistant row id, so an outcome keeps the id its attempt was reported under. One multi-row turn has three names: the stash's acknowledgement row, the newest row `pending` points at, and the transcript `turn_id`. Each path that ends a turn must say which identity it settles.
- Resuming a background turn settles an unmatched snapshot it replaces; the outcome must not depend on which of row ids, persisted ids and `turn_id` coincide. Turns are matched by identity, never by user text. A snapshot owned by a stash is demoted and the pairing recorded in `demotedSnapshotByStash`, the only point where ownership is known. A newer local turn that took the slot across an await is never retired.
- Snapshot provenance expires when its turn settles; a frame delivered to the active turn removes the snapshot mark. A still-streaming row belongs to the background stash that has kept taking its frames, not to the snapshot.
- Settled transports still holding tool parts for canvas catch-up are kept in a set so `notifyCanvasCaughtUp` can reach them; a single slot let a later turn strand an earlier one. Aborts and `reset`/`hydrate` dispose transports, so stale timers cannot overwrite replaced content.
- Graph activity counts ignore node materializations whose turn id is no longer the open turn.

### Stop

- A turn restored from a snapshot has no stream that will settle it. A 404 on cancel means the row is an orphan, and a 409 means its completion was never delivered; either retires it after a re-read. The re-read is time-bounded because the composer stays in `stopping` until it returns.
- For a turn this client started, neither status proves the run is over. It survives a 404, because Stop can arrive before the run's goroutine starts (the launch window). A 409 is left to `handleMessageDone`, and the prompt is handed back only on a terminal event; a delta after Stop means the turn is still live and would race the single-active-turn lock.
- Once any live frame has reached a restored turn, stop failures leave it alone. A stop rejection must not settle a newer turn sent while it was in flight, and a reconciliation snapshot that a newer turn has outrun is discarded.

### Tool-call settlement and frame routing

- A successful tool call that can mutate the canvas is held at `streaming` until the CRDT follower catches up (`canvasConfirmation`, `notifyCanvasCaughtUp`), bounded by `STALE_AFTER_MS`. Failed calls mutate nothing and most tools are read-only or navigational, so neither produces a `doc_update`; they settle at once. The mutating-tool set therefore controls user-visible latency. This mirrors the doc lifecycle's catch-up probe but is a separate signal.
- Catch-up can come before the terminal frame: on a healthy doc host the op's `doc_update` usually arrives while the tool is still running. The transport records applied updates, so a later terminal frame settles immediately and the row is never stranded.
- Live tool frames key on the provider `tool_call_id`, never on the audit row id.
- `message_id` is optional on `agent_active_tab`. A frame without it goes to the active slot when it names the displayed thread or no thread. For a background thread it reaches that thread's turn only when exactly one turn there is unsettled (`soleLiveBackgroundTurn`); otherwise it is dropped rather than guessed.

### Approval cards

Run-approval and consent cards (`agent_ask`) are answered through `answerAsk` and resolved by `agent_ask_resolved`. The server commits the first answer and replays the stored selection for every later one.

- **Two rules.** A click on a rendered card is never a no-op, and nothing that answers a card may leave it on screen with no way to release it. Both hold when the card is detached because its turn was aborted by a socket drop, settled by `agent_message_done`, or replaced by a newer `startTurn`.
- **No code path may approve a run on the user's behalf**, whatever the stored preference says.
- **`answerAsk` refuses to POST without `activeTurnId`**, so recovery restores both the card and the turn identity.
- **Retry.** An answer is retried once after 300 ms on network failure or a 5xx other than 501; the server re-drives the stored selection, so a resend cannot become a second choice. `ANSWER_ASK_TIMEOUT_MS` is a quarter of the shared 60 s deadline so one retry fits in it.
- **Ambiguous failures retire the card.** `asks.go` saves the answer and then wakes the turn, so a 500 may mean the answer already landed; offering the card again invites a contradictory click the server answers with the first selection. The card is retired and the user told the outcome is unknown, without the raw server text. A failure that repeats on retry still retires the card, with a notice.
- **Release paths.** With no surviving transport, the card retires on the HTTP response. With an attached turn, `commitAsk` arms a 15 s grace timer for `agent_ask_resolved` in case the frame is lost. If the resolution names another selection (another tab won), the user is warned. A request that rejects after the ask resolved stays quiet.
- **Answered state outlives the panel.** Cards live in the conversation store; approval dedupe is per conversation, kept across remount and dropped on leaving the thread. A retired card is not rebuilt from a transcript that still lists the ask, because the server reports an ask pending until the answer is committed and broadcast. The turn stays adopted. Cleanup is keyed to the thread the answer was given on, not the thread on screen.
- **Recovery restores lost asks.** Recovery polls carry the unanswered ask, taken only from the open row, never from a closed row carrying a spent one. An answer recorded through the 409 branch keeps a stale poll from drawing the card again. A frame the store could not route yet is not recorded as delivered. A row from a turn a later turn retired drops its approval card.
- A dropped `agent_ask` is reported to telemetry, not shown to the user.
- The unwatched ask title hold (15 min) is a display cap, not the server's wait.

## Consequences

- Any change to hydration, stash/resume, transcript restore or Stop must keep the "no turn stuck running" guarantee. Removing any buffering or identity check brings back the stranded-turn state.
- Approval UI state is never derived from transcripts alone. New answer paths must define how the card is released on success, failure and lost resolution.
- Resolver changes must never let a refused or stale id reach a turn POST. Any new binding source must release by workflow id.
- Anything that must not overtake a sent message uses the send gate; changes to the `api.ts` timeouts move `MAX_HOLD_MS` with them.
- Server-side changes to these endpoints need matching client changes. If the service changes a server fact above, update this record and the matching fake servers in `browser_tests/fixtures/` together.
