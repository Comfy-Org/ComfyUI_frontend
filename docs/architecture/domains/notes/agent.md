# In-App Agent notes

Constraints that code in the `agent` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Agent service facts

- The agent service enforces one active turn per thread: the assistant row stays `streaming` until the turn completes, fails or is cancelled, and turn posts return 409 until then.
- The service does not notice a dropped client socket (`/api/agent/events`); it keeps running the turn, keeps the row `streaming`, and keeps sending the same `message_id` on the new socket.
- An assistant row gets content only when it goes terminal, so a live turn has nothing to re-hydrate from.
- `StartTurn` writes a turn's user and assistant rows in one transaction, so a trailing user row without an assistant sibling belongs to no started turn.
- A `streaming` row may outlive its worker, because the server reclaims orphans only on a boot at least `staleStreamingCutoff` later.
- A turn parked on a run approval does not proceed until an answer is posted, and a dropped `agent_ask` frame leaves the user stuck with no error: the row stays `streaming` and every follow-up post is 409. The persisted row carries `pending_ask`, so recovery re-reads it on every poll and must recognise an ask already on screen; `agent_ask_resolved` is the canonical resolution.
- Run approval is answered over REST and the agent's `run` tool submits the job server-side, so the browser never POSTs `/api/prompt` for it and first learns of the job from the queue. `GET /api/jobs/{id}` returns the submitted `/api/prompt` body verbatim, which is all "open as workflow" can rebuild from.
- `getMessages` returns each row's `content` verbatim, including `attachment_refs` and `tool_calls`; transcript hydration rebuilds attachments and tool-call parts from it.
- The agent restart report and ComfyUI's `/ws` reconnect arrive on different sockets in either order, so every ComfyUI reconnect within ten minutes of a restart report refreshes node definitions; an unrelated reconnect in that window also refreshes, which is harmless.
- If the service changes any of these facts, update this list and the matching fake servers in `browser_tests/fixtures/` together.

## Agent REST and schema contracts

- Skill names in agent schemas are display-only and clamped, not rejected, so one long name cannot drop a frame or a transcript.
- `zTurnInProgressError` discriminates on `type: 'TURN_IN_PROGRESS'` because cancel and answer 409s carry no `type`; both ids are optional because the server resolves them best-effort.
- `DraftSnapshot` carries no version: `workflow_draft.version` is a projection-cache counter, not a concurrency token.
- A selected tab with no cloud id is sent with `currentTabUnbound` and its draft, even on an existing thread, so the server mints a workflow for that tab instead of reusing the thread's previous one; an empty mint would drop what is on the canvas. The agent follows the tab on screen and never silently retargets to another saved workflow.
- The turn `draft` is the agent's only picture of the canvas for its first read, so it must match what the user sees, including groups and node modes.
- `clientMessageId` is echoed onto `agent_turn_started`; its absence is an analytics gap, never a failed send.
- The turn POST carries `client_id` = this tab's ComfyUI socket id (`api.clientId`), because ComfyUI sends a prompt's execution events only to the submitting socket; every agent-started run must carry it.
- `Retry-After` HTTP-dates are parsed by hand to RFC 9110, because `Date.parse` accepts non-grammar inputs and is engine-dependent.
- Cloud lists workflows 100 per `offset` page with no cursor, snapshot or stable sort, so each page re-reads the previous last row and reports a shift as `offset_shifted`; a tab listed past the first page must still open its chat.
- A cloud workflow listing claims `complete` only when the walk reached a page that said so and could not have skipped a row; code that infers that a workflow is gone or a name is unique must check `complete`. Auth or parse failures on any page fail the listing; a later page failure keeps earlier pages only for transient errors (network, 5xx).
- `getCloudWorkflow` tells drafts from deletions: Cloud's `GetByID` excludes soft-deleted rows but, unlike `List`, keeps version-less drafts, which read `latest_version: 0`.
- `AskDeadline.expiresAtMs` is epoch milliseconds converted from the ask's server `expires_at`. It is absent when the server sets no per-ask wait, which is always the case for cloud asks.

## Workflow resolution and tab bindings

- A cloud list walk in `useAgentWorkflowResolver` superseded by a newer refresh reports the newer outcome; after dispose it settles as `incomplete` so it never waits on itself.
- A send joins a running walk that still covers its tabs (recent, no refusals since, same saved tabs) instead of restarting it, because restarting a long library walk can exceed the pre-send wait.
- A binding is stale when the cloud index names a different saved workflow than the bound tab and the tab's name resolves to another id; using it would write edits into the wrong graph.
- Only a 404 proves a cloud workflow was deleted; a 403 can come from auth middleware.
- Only the workflow-scoped "not found or access denied" refusal releases a binding; a thread-scoped refusal names another resource.
- A refused workflow id is released by workflow id, never by tab path, and also removed from the name-derived cloud index, because `cloudIdFor` reads the index before the binding store and refresh errors are swallowed.
- `agentWorkflowTabBindingStore.unbindWorkflow` drops by workflow id because the path may now belong to another workflow; `agent_active_tab`, reference navigation and `commitWorkflowTarget` rebind tab paths without bumping the send generation.
- A refused workflow id is released even after the send generation has moved on, because the binding store is page-global.
- Every tab created through `createTemporary`/`createNewWorkflow` gets a graph id from `ensureWorkflowId` before it opens, so after a reload (which resets `boundWorkflowId`) `cloudIdFor` resolves the bound id from the persisted record without re-flagging the tab as unbound or re-minting.
- Reattachment of a binding after navigation is explicit (PR #16849), never an automatic restore.
- Server-minted documents fill the canvas through the CRDT follower; activation and server-side minting never load, save or adopt the canvas directly.
- `rememberedWorkflowId` is page-scoped so a resumed turn keeps its binding across a panel remount, and is cleared when no thread survives.
- `boundWorkflowId` is the CRDT follower's subscribe target: set on turn ack or an active-tab switch, cleared by `newChat` and `loadThread`.
- `reportedWorkflowBind` is the workflow last reported for the current thread, so the ack does not re-report a transition a selection already committed; `pendingWorkflowBind` holds a target selection committed before its thread exists until the ack that binds it.
- `adopted` receives `turnId` only while the accepted turn still runs, so a result workflow the originating tab does not show (an attached workflow imported as its own draft) can open as that turn's tab; a turn stopped on acceptance omits it.
- `bindWorkflow()` can land between `sendMessage`'s `prepare()` and the POST ack, through a late `agent_active_tab` frame, `loadThread`, or an overlapping send, so a binding captured before `prepare()` is stale when the ack's `workflow_id` is compared.

## Turn attribution

- The workflow, draft and selection owner of a turn are all resolved for the originating tab; tab switches during `prepare()` must not move the turn.
- `origin` and the selection owner are read after `prepare()`, because the tab's cloud id may only resolve then (QAF-19), and never from the tab active after the hold; turn attribution never reads "the active tab" after an await.
- Selection ownership follows the node's workflow, not the tab on screen at send time, and a selection posts `workflow_id` with `node_ids` because the backend would otherwise guess the owner.
- `open_tabs` is context, not attribution, so it still travels when there is no origin tab.

## Sending and run mode

- Steps before the first response timer, `getAuthHeader()` among them, have no deadline of their own and are covered by a budget inside `MAX_HOLD_MS`, not a bound. `MAX_HOLD_MS` is derived from the request timeouts it imports from `packages/api-client/src/apiTimeouts.ts` and no test compares the two values; the derivation is the guard.
- After waking, a parked run-mode save checks the revision so two parked saves do not race. A parked save does not bump `saveRevision` again, so a run-mode load applies only if both the save revision and the applied revision are unchanged.
- Gateway 502/504 on the turn POST are uncertain (the turn may be persisted); 500 is not, because both handlers return 500 only before `StartTurn` persists.
- Local agent turns refresh the credential on an interval; cloud turns do not need to.
- The client drops frames pushed before `activeTurnId` is set, with no retry. Stop renders from `isSending`, so a visible Stop does not mean the turn was acknowledged.

## Agent socket and identity

- A socket drop does not abort a turn locally; recovery re-checks the server once on reconnect.
- `agentEventSource.onStatus` reports the current state synchronously on subscribe, so an initial `false` is a snapshot, not a transition, and must not abort a surviving turn.
- In `agentEventSource` connect, a stale auth read (generation changed) leaves the `connecting` latch alone, and the latch is released only after the auth read returns, because releasing earlier allowed a second read and an orphaned socket. `disconnect()` clears the latch so a hung auth read cannot block future connects.
- An unreadable agent credential is retried on backoff, and only a connection that lasted `maxReconnectDelayMs` resets the backoff, so backoff keeps growing under flapping.
- In `agentIdentity`, the report budget equals `MAX_ATTEMPTS` and is separate from the attempt budget, which resets on every socket reopen. Terminal failures (401/403/404) always report; after the budget, one "still failing" marker distinguishes long flapping from one cycle, and `totalFailures` resets only on `reset()`.
- The local agent server moves ownership only when a request carries both the new credential and the previous owner's (`authority.go`, `HandOff`). The previous credential is overwritten everywhere before a `credential_not_owner` refusal arrives, so it is captured at identity change (`captureOutgoingCredentialForHandoff`, from `peekLastAgentCredential`) into a mailbox that taking clears, so only one racing refusal retries.
- A refused owner handoff cannot be fixed by retrying; restarting ComfyUI is the only route (`AgentOwnerHandoffFailedError`).

## Hydration buffers

- Hydration buffers in `useAgentSession` live at page scope, keyed by thread, because hydration outlives the panel and several hydrates often overlap (`start()` plus a history pick).
- Frames for a thread whose hydrate is fetching are buffered, because nothing can route them until the transcript installs a transport and a lost `agent_message_done` leaves the restored turn running forever. A terminal frame arriving mid-hydrate goes to the superseding hydrate, to the successor when the panel closes mid-fetch, or to a same-thread stash.
- A new hydrate claims an in-flight hydrate's frames when it is armed, not when the older one finishes, because the GETs resolve in either order; frames are moved, not copied. `loadThread` discards stale responses but never aborts their requests, so stacked hydrates of one thread must not lose or duplicate a frame.
- While a buffer's GET is pending, the mailbox TTL and count cap are suspended and only the per-queue frame cap holds. `drainHydration` runs from `finally`, unregisters regardless of `stopped`, and parks frames for a successor under fresh bounds; a buffer reaching the mailbox again gets a fresh TTL.
- Buffered replay is deferred through `ingest` so a frame still reaches the background turn it belongs to; eviction drops non-terminal frames first, and only the buffer's own registration is ever deleted.
- A routable frame is delivered immediately. A terminal frame is also retained, because `stop()` before transcript install would otherwise lose it; deltas are not retained because they would render twice.
- Routability is asked of `liveTurns()` as a whole, never re-derived from its parts.

## Transcript restore

- `agentTranscript.ts` must never produce a part or card that nothing can settle.
- On a restored row, `pending`/`running` tool calls are clamped to `done`; only the live row keeps `streaming`. A live-row entry without a `tool_call_id` is dropped, because the later live frame is keyed by the real id and could never settle it.
- Tool calls are deduped across all assistant rows of a turn, keeping the first position; a later terminal status replaces an earlier non-terminal one, and an unknown status counts as terminal so the dedupe never overwrites it.
- `settleLiveMessage` clamps running tool calls and removes open `runApproval` asks on a row that will not get a transport, so no enabled card posts to an inactive turn.
- `liveTranscriptTurn`: only the newest turn's newest assistant row can be live; an older `streaming` row is a stale write.
- While a REST-rebuilt turn has no parts the live row shows `thinking`; a resumed turn with parts shows `working`.

## Restoration, turn identity and Stop

- A `streaming` row restores a live turn; a later row of another started turn, or a later row of the same turn, retires it.
- A hydrated turn renders under its user-row turn id but is addressed on the wire by its assistant row id, so an outcome keeps the id its attempt was reported under. One multi-row turn has three names (the stash's acknowledgement row, the newest row `pending` points at, and the transcript `turn_id`), and each path that ends a turn must say which identity it settles.
- Resuming a background turn settles an unmatched snapshot it replaces, independent of which of row ids, persisted ids and `turn_id` coincide; turns are matched by identity, never by user text. A snapshot owned by a stash is demoted and recorded in `demotedSnapshotByStash`, the only point where ownership is known. A newer local turn that took the slot across an await is never retired.
- Snapshot provenance expires when its turn settles, and a frame delivered to the active turn removes the snapshot mark. A still-streaming row belongs to the background stash that has kept taking its frames, not to the snapshot.
- `agentConversationStore` keeps settled transports that still hold tool parts awaiting canvas catch-up in a set, so `notifyCanvasCaughtUp` reaches all of them; a single slot let a later turn strand an earlier one. Aborts and `reset`/`hydrate` dispose transports so stale timers cannot overwrite replaced content.
- Graph activity counts ignore node materializations whose turn id is no longer the open turn.
- A snapshot-restored turn has no stream to settle it: a 404 on cancel (orphan row) or 409 (completion never delivered) retires it after a time-bounded re-read, bounded because the composer stays in `stopping` until it returns.
- A turn this client started survives a 404 on cancel, because Stop can arrive before the run's goroutine starts. A 409 is left to `handleMessageDone`, and the prompt is handed back only on a terminal event; a delta after Stop means the turn is still live and would race the single-active-turn lock.
- Once any live frame has reached a restored turn, stop failures leave it alone. A stop rejection must not settle a newer turn sent while it was in flight, and a reconciliation snapshot that a newer turn has outrun is discarded.
- Any change to hydration, stash/resume, transcript restore or Stop must keep the "no turn stuck running" guarantee.

## Tool-call settlement and frame routing

- A successful canvas-mutating tool call is shown as `streaming` until the CRDT follower catches up (`canvasConfirmation`, `notifyCanvasCaughtUp`), bounded by `STALE_AFTER_MS`. Failed and read-only or navigational calls produce no `doc_update` and settle at once, so the mutating-tool set controls user-visible latency. This mirrors the doc lifecycle's catch-up probe but is a separate signal.
- On a healthy doc host the op's `doc_update` usually arrives before the tool's terminal frame; `agentEventTransport` records applied updates so a later terminal frame settles immediately.
- Live tool frames key on the provider `tool_call_id`, never on the audit row id.
- `message_id` is optional on `agent_active_tab`. A frame without it goes to the active slot when it names the displayed thread or no thread; for a background thread it reaches that thread's turn only when exactly one turn there is unsettled (`soleLiveBackgroundTurn`), otherwise it is dropped rather than guessed.

## Approval cards

- No code path may approve a run on the user's behalf, whatever the stored preference says.
- `answerAsk` refuses to POST without `activeTurnId`, so recovery restores both the card and the turn identity.
- `ANSWER_ASK_TIMEOUT_MS` is a quarter of the shared 60 s deadline so one retry fits inside it.
- With no surviving transport an answered card retires on the HTTP response. If `agent_ask_resolved` names another selection (another tab won), the user is warned; a request that rejects after the ask resolved stays quiet.
- Approval dedupe in `agentConversationStore` is per conversation: kept across remount, dropped on leaving the thread. Answer cleanup is keyed to the thread the answer was given on, not the thread on screen, and the turn stays adopted.
- Recovery takes an unanswered ask only from the open row, never from a closed row carrying a spent one. An answer recorded through the 409 branch keeps a stale poll from drawing the card again, a frame the store could not route yet is not recorded as delivered, and a row from a turn a later turn retired drops its approval card.
- A dropped `agent_ask` is reported to telemetry, not shown to the user.
- The unwatched ask title hold (15 min) is a display cap, not the server's wait.

## Consent and startup offer

- Closing the Agent panel or choosing Skip on the consent card answers the startup offer for the account/workspace scope it happened in, so a held or late offer for that scope stays closed. On the same page, another scope that resolves later still gets its own offer. A launch that starts after the answer prepares no startup offer for any scope, because the answer also ends automatic opens (see Automatic panel opens); closing the panel before a late startup offer arrives counts as the answer for that launch.
- A startup-offer answer given while the scope is resolving belongs to the next scope that resolves, not every later one.
- Dismissing the consent card without a decision is not an answer: the card is not shown again in that scope on the same page, but no introduction response is saved, so a later eligible launch can offer it again.
- `ConsentOfferHooks.canShow` is asked right before the card mounts, after every preceding await. `errorContext` is kept with a signed-out Agree so the chip comes back after the sign-in reload.
- `agentConsentStore`'s `ensureScope` and `load` raise the same missing-auth message, so the failure reason comes from which call was in flight, not from the error.
- The consent dialog closes through `closeDialog`, which fires `onClose` once; `closeWith` settles the accepted outcome before closing, so its own close does not also record a dismissal.
- The consent offer exit reporter is not gated on the agent flag: an unflagged load reports nothing only because `loadConsentIfEligible` returns while the panel is not enabled, and an offer that began while enabled still reports its exit if the flag turns off mid-flight.

## Ask agent contexts

- An `AgentErrorContext`'s `workflowPath` is three-valued: a path names the origin workflow, `null` means no workflow, and omission means unspecified; the panel checks the active workflow against it and warns when it is `null`.
- `AskAgentOptions.beforeAttach` runs after the consent step; resolving `false` cancels the ask, and on `true` the context is rebuilt against the workflow active at that moment.

## Composer attachment intake

- `attachableFiles` claims files by name and accepts an empty MIME type, because browsers often send glb, md, wav and m4a drops with an empty or generic type; intake must not rely on `DataTransfer` MIME types or on `File` objects being present.
- The panel cancels `dragover` for file drags, or the browser fires no `drop`.
- Only drags carrying `MIME_ASSET_INFO` are claimed as asset-card drags, because plain `text/uri-list` matches any dragged hyperlink; the panel fetches the URI. For a non-first batch output the attachment `ref` is the bare output filename (content hash left out on purpose), and the drop-time `previewUrl` is preferred over a built `/view?…&type=input` URL, which would not resolve to that output.
- A mixed clipboard (bitmap plus text from a spreadsheet or document copy) keeps both the attachment and the text.
- Inline prompt paste uses `preserveWhitespace: 'full'`, because ProseMirror's default clipboard parser collapses whitespace in inline slices.
- A size or type rejection shows a toast with the configured server limit and never raises the agent-failure overlay, which tells the user the agent broke.
- One input-asset refresh runs per dropped batch, because overlapping refreshes coalesce into the in-flight query without a trailing run and would drop an asset committed mid-refresh.
- `uploadDeadlineMs` is a handshake allowance plus size over a floor throughput, not a stall timer, because `fetch` uploads report no progress.
- Rehydrated attachments take labels, previews and `kind` from the persisted media kind (`attachment_refs`), because a library asset can be attached under a bare content hash with no extension. Preview and media URLs are not rehydrated; `ref` resolves the file.
- The composer's chip selector escapes quotes and backslashes in filenames; the control-character branch stays for CSS-string conformance although Chromium accepts raw control characters.

## Prompt references

- Skill and workflow reference `textOffset` values are UTF-16 code-unit offsets into the prompt text, excluding reference tokens. `SkillReference.workflowIndex` counts the workflow references before the skill, so order holds at equal offsets.

## Paywall

- The standing paywall card treats `null` funds as "not loaded", never "no funds"; otherwise every funded user sees an out-of-credits card on every cold start.
- Paywall impressions, inline and standing, wait for the capability read to settle, because a card naming the wrong remediation is worse than none. An unavailable read counts as settled; gating on `snapshotAuthoritative` let the card render and report its Add credits click with no impression.
- When the capability read is not authoritative, `canTopUp` is a guess and the impression reason is reported as `unknown`.
- Besides the inline card on a turn whose POST returned 402 `no_funds`, the panel shows a standing card beside the composer (`creditsExhausted`) driven by the funds signal (`agentHasFunds`) rather than a refusal, because exhaustion the browser cannot observe (a turn that died at the agent runtime's own LLM hop, a user who never types again) would otherwise get no upgrade path and no `app:agent_paywall_shown` impression.
- The standing card shows only on consolidated (workspace) billing, only after the billing capability read has settled, and only when the presentation has a next step, and it never blocks the composer. Legacy billing is excluded because legacy loading turns "unknown" into "zero" and would show the card to funded users; extending it waits until legacy loading keeps `null` and "unsettled" distinct from exhaustion.
- The standing card yields only to an unresolved inline card that is the latest transcript entry, because two cards with identical copy is a bug; an older inline card scrolled away must not hide it.
- The standing card's impression is reported once per exhaustion episode, not per render, so impressions do not scale with session length and paywall funnel numbers count episodes. `refused_send` and `credits_exhausted` stay separate surfaces in telemetry.

## Telemetry

- `request_path` is absent when no request is known, never guessed from the call site, and an absent HTTP status stays absent, because a `0` would read as a real status in a PostHog breakdown.
- Grouping identity does not follow the backend's wording, but the caller-facing error keeps that wording for the UI.
- Agent auth rejections report a constant Sentry message with details as tags; backend text goes to the caller only, and the error is marked reported so caller catch blocks do not report it again. A REST 403 report is deduplicated per session.
- `client_message_id` on `app:agent_message_sent` must equal the value posted with the turn, which the server echoes onto `agent_turn_started`; a mismatch makes the funnel join return zero rows with no other failure, so a test asserts the wire key.
- Starter-prompt events report both `prompt_count` and `visible_prompt_count`, so a narrow panel can be told apart from a smaller prompt set.
- Only empty-state chips pass `starterPrompt` to `useComposer.insert`; a new suggestion affordance needs its own origin contract rather than joining the starter-prompt population.
- `promptOrigin` and `starterPrompt` in `agentComposerStore` share one submission and retry-restore lifecycle, so they never disagree about whether a draft came from a chip.
- Starter prompt slot ids (`STARTER_PROMPT_IDS`) are index-aligned with the prompt and icon tables, indices past the table are `unregistered`, and an id identifies copy only together with the displayed-label hash and source locale.
- After a bfcache restore (same frozen heap), the next `pagehide` must not re-report a panel-open interval already reported.
- The free-use notice dismissal key is per account, because a browser-wide key would hide the notice from the next account while still reporting it as exposed, diluting the experiment arm.

## Panel lifecycle and interaction

- Each `runPanelTeardown` step runs in its own try/catch, reports its own failure and never re-throws, and the reporter call has its own try/catch, because an error escaping an unmount hook reaches Vue's `logError`, which re-throws outside production (no `app.config.errorHandler`) and skips the rest of `unmountComponent`.
- Teardown steps are a keyed record whose key names the failure in telemetry; insertion order is run order because no key is integer-like. Steps return `undefined`, not `void`, so an async step fails to compile.
- Draft tracking also watches `chatDrafts.draftKey`, because a new chat replacing a pending one in the same tab can leave both the thread id and the tab path unchanged.
- The panel claims the minimap's agent decoration layer while mounted and releases it on unmount.
- The workflow tab activity tracker is registered once from extension setup, so it keeps tab state correct while the panel is unmounted.
- The composer handles Escape through a global override registered with `keybindingService`, because after a pointer click on Send, Chrome leaves focus on the button and Safari and Firefox on `<body>`, so an editor-scoped handler never fires. Shortcuts that must work after a pointer click cannot rely on editor focus.
- `commitPendingCanvasPlacement` commits a node placed from canvas search before focus moves into the panel, because the placement stays outside recorded state until a canvas click that moving focus skips.
- Chat history rename (`ChatHistoryScreen`) commits on blur, matching `LayerPanel.vue`, because discarding lost typed input on any tab or window switch.
- The rename editor takes focus on every mount, so a row that regroups mid-rename gets focus back, but selects all only on first open, so a remount does not wipe typed text. Reka UI's close focus-restore is blocked only when a rename just started; otherwise Escape or outside-click returns focus to the trigger.
- The onboarding coach's device-wide "seen" flag predates per-scope consent; `adoptSharedOnboardingFlag` moves it onto the current scope once and deletes it, only for a scope that had already accepted consent when it loaded.
- Tour replay while App Mode defers the coach clears the persisted flag (`resetCoach`), so the request persists and the tour waits for the coach to mount. `resetCoach` is for when no tour is live; a mounted tour uses `restart()` so it reacts without a remount.
- `useCanvasSelection`'s `onNodesAdded` fires for user additions (canvas tracking or a mention), never for draft restoration.
- The coach's shown event is reported off `visible`, the condition the card renders on, so a tour waiting for its target is not counted as seen.
- The agent tab opens at the template's viewport (`offset [0,0]`, `scale 1`) so the follower's first nodes are on screen.
- Adoption and tab activation set the turn spinner; the status watch only re-arms it after the stash/resume of a panel remount, where those setters do not run.
- Opening a conversation (`ConversationView`) refreshes the skill catalog; a live turn does not, because the session refreshes when the turn ends.
- `canRenderOffscreen` treats a 3D URL without a `filename` query as permanently unrenderable and does not retry it, because Load3D resolves model data through that query.
- `resolveReplyAssetDownload` attaches credentials only to the exact same-origin API view route.
- Users in mainland China start on the Fast model option as a visible saved preference (product call, 2026-12-04), never a silent swap; a pick made during the region probe, or a send already in flight, wins.
- CRDT dev-panel chip state lives outside the panel mount, because the dev panel sits under `v-if="!showHistory"` and per-mount state would bring back a chip the user hid.
- `LinearView` always docks the agent panel with `hasOpaqueNeighbor`, because app mode hides the canvas so the panel never borders the bare graph; in the graph view the splitter overlay decides it.
- The Claude and Codex mark paths in `agentMarkPaths.ts` are drawn in a 24-unit square that `AgentMark` scales into its 20-unit viewBox, so a replacement path uses the same 24-unit space.

## CRDT follower composition and lifetime

- The composition root injects the renderer-owned layout port into the follower; follower core under `crdt/` does not import renderer or LiteGraph values.
- The op producer and follower sessions live for the page (`retainDocOpMinterForPage`, `retainAgentFollowerSessionsForPage`); a panel close cannot stop them, and only page teardown and tests call `destroyAgentPageOpMinters` and `destroyAgentPageSession`.
- `FollowerSessionLease.release` is idempotent: a repeat release never decrements the holder count twice.
- `useAgentCrdtFollower` reads its `getGraph` option reactively, so a `null` to graph flip syncs the graph from the document without waiting for a remote frame.
- `AgentPanelRoot.vue` creates a single follower and drives it with the reactive bound workflow; frames for a workflow the follower has left are counted and dropped.
- The background subscription is suspended while the bound tab is inactive. Reopening catches up only after `activeState` hydrates the stores and applies only the changes collected while inactive, never a full-snapshot replay.
- Collected changes are applied when the active binding is established, because activation does not change graph identity and does not re-trigger the readiness watcher.
- `boundRootGraphId` reads the bound workflow's serialized root id, which `beforeLoadNewGraph` persists before the shared graph is rewritten.
- Follower teardown is total, because a surviving listener applies every later update twice after a remount; it runs every cleanup step and never re-throws, because Vue re-throws in dev and aborts unmount. `LayoutFollowerBridge` teardown always detaches listeners and destroys its doc even if unsubscribe fails.
- `api` dispatches `reconnected` only on a reconnect, so on the first socket open the composition root calls `reconcile()` on socket activity; otherwise a subscribe attempted before the socket opened is lost.

## CRDT subscription lifecycle (`AgentCrdtDocLifecycle`)

- The doc id is persisted per tab in sessionStorage with a page-load nonce and a 5-minute sliding TTL, re-stamped at most every half TTL, so an in-page remount can rebind. A full reload never rebinds and a duplicated tab gets a new nonce. It is a remount aid only; replica continuity across a panel close belongs to the session registry of ADR-CRDT-FOLLOWER-the-workflow-document-owns-the-follower-session.
- A server refusal (`doc_subscribed {ok:false}`) is retried with backoff, because transport reconcile cannot fix a delivered frame.
- A refusal that arrives after a confirm and before the next send is a late answer to an older attempt and is discarded unless it invalidates the subscription.
- The stale-channel probe calls `resubscribe()`, not `reconcile()`, because intent equals reality on a stale channel.
- A confirmed subscribe without its catch-up arms the short `SUBSCRIBE_CATCHUP_GRACE_MS` probe, not only the 30 s stale probe; the fast grace is used once per gap episode.
- A manual `retry()` releases the ack-timeout give-up latch only when the resubscribe it triggers actually goes out.
- If the reopened socket stays silent through another three ack timeouts, or no reconnect transport was supplied, the give-up is terminal and counts against the refusal budget.
- Each ack timeout spends a retry from the refusal budget, so a subscribe sent after that budget is spent gives up on its first timeout without reopening the socket.
- Permanent refusals notify once per workflow episode; a reconnect resets budgets but not the notified workflow, and a permanent give-up clears any armed retry. `unsupported` never notifies, because the surface is off for the deployment.
- The bridge clears send reality before it re-dispatches a refusal, because `onSubscribed` calls `sender.abortIfUnbound()` synchronously. Cleanup that could strand held or in-flight ops runs before consumers such as the toast store are notified.

## CRDT bridge and lineage (`LayoutFollowerBridge`)

- Semantic and layout state are separate Y.Docs; the bridge never writes the layout store.
- Subscription intent and transport reality are separate fields, because a single field blocked every retry after a send failed before the socket opened.
- The follower doc is re-minted only on a lineage break (`doc_reset` or a different workflow); otherwise two workflows' histories merge. A new lineage's subscribe carries the fresh doc's empty state vector, never the old one, which would make the host compute a meaningless delta.
- `follower_replaced` is dispatched even when the send cannot leave a closed socket; consumers rebind on their own intent.
- An ack at seq 0 with nothing applied means no document exists yet (`isPreMintBaseline`). The backend mints a document lazily on the first agent turn from the canvas (`ensureDoc`, actor `system:mint`) and sends a `doc_reset` with no `doc_update`.
- A reset only arms the next frame to replace the graph (`AgentCrdtProjection.replaceOnNextFrame`); nothing is cleared before the new lineage's first frame lands, so nodes stay on screen. The bridge drops a reset received before the follower subscribed and resubscribes after dispatching one.

## CRDT frames and schema

- `DocFrameClient.send` never throws; "not connected yet" is a normal state and callers reconcile on the returned boolean.
- `followerDoc.applyRemoteUpdate` decodes the whole update first, so apply is all-or-nothing.
- Frame base64 must be canonical, because `atob` is lenient. The encoded-field cap matches cloud's `MaxDocFrameB64Len`. The awareness size check is defence in depth; Go HTML-escapes, so the server count is stricter.
- Effect-frame actors are advisory and dropped if malformed. `doc_reset` carries no payload; fresh state arrives through normal catch-up.
- The schema gate is checked on every merged frame (see ADR-CRDT-FOLLOWER-schema-gate-fails-closed-per-frame-and-never-migrates).
- Confirmed human deletes stay pending until their effect frame arrives.
- `appliedLive` excludes catch-up frames, because a canvas-sync baseline would otherwise read the catch-up as its own update. Outcome counters are disjoint and counted where each outcome is decided.
- The client parser never filters a `doc_ops` batch member by member: a malformed or deferred entry such as `reset_doc` travels in place to `applyOps`, which produces the real abort-remainder verdict, or the whole frame is rejected as `invalid_frame`.

## CRDT follower status (`agentCrdtStatus`)

- `outcomes.applied` counts frames that passed the composable's filter and a bound adapter session applied; `skipped`, frames received but not applied (inactive target, workflow mismatch, or no bound session); `errored`, merged docs that failed the KA-11 read gate (`schema_error`); `dropped`, stale or duplicate frames the bridge discarded before they became `doc_update` (`doc_stale`).
- `updatesApplied` mirrors `bridge.follower.updatesApplied` (Yjs merges, reset on `doc_reset` and `follower_replaced`) and is not interchangeable with the monotonic `outcomes.applied`.
- `canvasStaleCause` is the edge that most recently made the canvas stale and is null exactly when `canvasMayBeStale` is false; `projection_failed` is reported only when no sync edge holds.

## Doc relay and applier wire facts

- Relay or applier changes to any fact in this section break the follower and sender. Conformance tests run against the pinned comfy-multi-player so a pin bump surfaces them.
- `handleDocSubscribe` joins the fan-out, acks with `seq=N`, then sends a catch-up at that same `N`; live `N+1` can overtake the ack. Exactly one frame at the ack's seq bypasses the stale check, because it carries what the state vector lacked.
- An ack never rewinds an applied baseline. Without a following `doc_update`, the ack's seq becomes the outbound base version.
- Go `omitempty` fields read as empty, never malformed: a seq-0 ack has no `seq`; an omitted `lineage_seq` on an accepted ack is lineage 0 (also where pre-lineage documents sit); rejections carry neither `applied` nor `skipped`; a fully applied batch has no `skipped`; a full redelivery has no `applied`; awareness frames omit an empty `state`, and `null` counts as absent.
- Every submitted op gets an outcome. The unprocessed tail of a failed batch is `rejected/batch_aborted`, which the sender's reconcile keys on; reconcile resends the batch minus the failed op with the same `op_id`s.
- A write to a missing node is `no-op` (delete-wins), never an error. Equal stamps are tie-broken by actor id on every replica. A clear is minted against a later observed seq so it does not lose to a same-base add.
- `reset_doc` stays outside `GraphOperation`, enforced at compile time.
- The cloud relay rejects an empty `doc_ops` batch or duplicate `op_id`s before the applier runs, so such a batch never mutates the document.
- Widget-write rejections match on `code`, never `message`. `op_id` is optional on a failure, so the failing op is resolved by index; when both are present the minted `op_id` wins as defence at the trust boundary.
- Frontend-only classes (Note, custom Get/Set, blueprint hosts with promoted widgets) are absent from the pinned catalog, so the host rejects their `add_node`.
- Schema v5 stores one widget register per occurrence of a name in a class's widget order (v4 stored one per name). The `dup#N` occurrence mapping is pinned so a pin change that remaps occurrences fails loudly.
- The `docHostMintedSink` fixture is bytes minted by the cloud doc host, not a `mint()` call, because same-build minting cannot observe host/client schema skew. Regenerate it when the cloud pin changes.

## CRDT projection onto the live graph

- Y observers fire synchronously in `applyRemoteUpdate`, so each frame sees its own changes (`DocChangeCollector`); changes stay collected until a graph exists.
- `DocChangeCollector` ignores nested `Y.Array` events on a node other than its opaque widgets array, so an in-place splice of a node's `inputs` is not projected; replacing the whole node map is.
- A `DocNodeDelta` is not necessarily one frame's: `applyCollected` reports a whole batch, and the no-graph `applyFrame` path omits entries already reported on an earlier pending frame.
- Remote provenance covers only the synchronous graph operation; callback work queued past it is a separate local edit.
- Only title, mode, flags, properties and similar fields sync; slots follow links and layout stays local. `flags.ghost` is never document state, and an inbound `add_node` with `ghost: true` still produces a selectable node.
- `LocalWidgetWrites` holds a frame's value for a register with an in-flight local write until the document shows the local value or the write settles. Only the latest local value per register counts, interior (`path`) writes are not tracked, and a dropped own-echo frame settles holds against the document.
- On a rejected batch only the registers the rejected ops claimed are restored from the document, and nodes the document lacks are removed with their links. A rejected batch can have an applied prefix and is shown as `partial`.
- Widget-write rejection copy requires both a widget code and a widget-write op, because some codes also apply to `add_node`.
- Node shapes that `configure` maps over unchecked are validated. Empty combo option lists are allowed because the loader accepts them; slot link refs are not validated because they are discarded.
- Widget values are stored by name and projected to the positional order `configure` expects. Named entries beat overflow aliases, judged against the whole document map; on initial configure the named key beats its positional alias and a later alias-only frame does not overturn it. Apply order is live widgets, then aliases, then unmounted names, retried each round.
- The follower's widget write always assigns `widget.value`, because a `DynamicCombo` getter already reports the new value and its setter mounts sub-widgets.
- The frontend cannot hold two widgets under one name: the second occurrence is refused at registration and reported, and writes to its register apply in the document but are skipped on the canvas with a report, never sent to the kept widget.
- cmp's `insert_workflow` remaps node ids to `insert:<opId>:<scope>:node:<id>` (`remapInsertedWorkflowIds`), so sent ids never appear on the canvas.
- Projected sizes are floored at `computeSize()` to match every human path, or undo records a phantom edit. Pending bounds are measured without writing the collapsed-width cache.
- Follower telemetry reports only the actor kind, because the rest of the actor string identifies a user. Constructor-fallback shells are tracked separately from nodes with errors.
- The debug snapshot reads through the package's read-only snapshot API, so reporting never creates roots or writable handles.
- Remote and human paths must produce the same live state, or undo and change tracking diverge.

## CRDT applier: untrusted shapes and subgraph hosts

- Subgraph-definition readers never throw and never reshape, because they run inside the frame reconcile where one unreadable value stalls every node. Shared types are read with `toJSON()` because `structuredClone` throws on Y types, and readers never call `Y.Doc.getMap`, which creates the type as a side effect.
- Document root ids are passed to id dedupe before subgraph definitions register. `namedValuesRestore` is set only around definition configure, `__proto__` keys are filtered, and order registers keep first occurrences like LiteGraph.
- `promotedNames` is `undefined` when there is no definition and `null` when it is unreadable, which fails closed.
- The definition, not the opaque array, owns the promoted surface. cmp mints a host serialized with `widgets_values: []` with an empty named `widgets` map, and its first promoted write (`applyPromotedHostWrite`) deletes that map and sets `__widgets_opaque` in one transaction, which the follower treats as an opaque promoted write.
- A longer opaque array is reported as drift and the current value kept; a shorter one keeps the current value; a Y.Array edited in place is still re-read; a malformed opaque payload is skipped. Drift is reported once per session, not per frame.
- Initial load registers subgraph host widgets under promoted names, never positional keys.
- cmp writes host slots only as `grow` claims them, so a missing declared slot keeps its live link and is not synthesized as `link: null`; a link retargeted onto an undeclared slot is removed live.
- "Already live" means the same node type, so a retyped node, or a host retyped to another definition, is rebuilt.

## CRDT client-only state

- A subscribe catch-up merges into the canvas and has no authority over state the document does not carry: an autogrow spare slot, a node colour, a manual title, or nodes the document has never heard of.
- The follower applies `connect` through `LGraphNode.connect`, so autogrow hooks keep the spare slot; growing an autogrow group must not retarget wires below it, because saved documents address inputs by index.
- A hand-added node whose `add_node` is unacknowledged survives the first catch-up after reload.
- Agent writes never take the camera off content the user is viewing; empty-canvas framing follows ADR-AGENT-VIEWPORT-agent-batches-on-an-empty-canvas-are-framed-not-relocated.
- The first frame after a subscribe is a resync and never repositions nodes, so a template insert must arrive after the catch-up has been applied to be placed beside existing content.
- Moving the follower to full-snapshot reconcile, unstable node keys, or eager reset sweeps reintroduces reported bugs (spare-slot loss, blank canvas during runs, media restarts); the agent specs under `browser_tests/tests/agent/` pin these.

## CRDT human edit minting (`docOpMinter`)

- Only `local` intents mint; provenance comes from the intent, never inferred.
- The minter collects one tick's intents synchronously and enqueues them as one batch at end of tick. `add_node` is snapshotted then because paste configures after adding, and a node added and removed in one tick mints nothing.
- The bound root graph id comes from serialized state, not the live canvas, so it is correct during a tab switch.
- The doc-bound check reads the live graph at mint time and never latches, because a workflow switch rebuilds the canvas without changing panel flags and `LGraph.clear` rotates a graph id in place.
- A doc-bound root graph mints node ids from the range disjoint from the agent's (see ADR-GRAPH-MODEL-doc-bound-graphs-mint-node-ids-disjoint-from-the-agent).
- `shouldMint` checks only the flag, the binding and teardown, so the binding outlives the turn and typing into an agent-created widget while the agent is idle still round-trips.
- A canvas rename mints `set_node_field`; title and `mode` are in the frozen op vocabulary. Changes to that vocabulary or to relay validation need matching follower and sender updates.
- The minter strips `flags.ghost`, and the private `__incarnation` key never leaks into a pasted `add_node`.
- Ephemeral widgets such as `$$node-text-preview` and `preview_text` are never minted. `PreviewAny` has no widget inputs, so `preview_text` could only be `unknown_widget` to the host.
- Uncatalogued classes keep positional `widgets_values`, which the applier stores opaquely; when a catalog is shorter than a dynamic combo's sub-widgets, the overflow is stored under `_extra_N`.
- When a class repeats a widget name, the minter addresses the register of the widget the follower kept and refuses the other.
- The subgraph definition decides where a promoted write goes, because the instance's `inputs` mirror can omit a declared promoted input.
- Promoted host writes wait for catch-up (deadline = the ack timeout budget) instead of being refused. In a pre-mint binding a write still held at the deadline stays on the canvas, because the turn-start mint seeds from it.
- A live index into a promoted array is accepted only if the document's count and promoted-name order agree; with no array yet, the definition order applies. Refused writes are dropped before enqueue so one rejection cannot abort the batch.
- A widget write is in flight while the document still reads its pre-write value, and an in-flight selector write decides dynamic-combo grow.
- Every minter caller supplies `docWidgetValue`, because without it the dynamic-combo selection gate cannot tell a stale document from one that lacks the widget.
- `deliverHeldRestores` sends held undo/redo restores once the document can receive them and drops them if the binding moved.
- Any new op that addresses slots or widgets translates live positions to document positions before minting.
- Tests that mint wire ops use `baseVersion >= 1`, so the baseVersion-0 stamp-ordering quirk cannot pass for the bug a test targets.

## CRDT envelope and sender (`opEnvelope`, `opSender`)

- `GraphOperation` is derived from the package's op union; only the transport layer adds `op_id`, `actor`, `base_version` and `stamp`.
- `op_id` is minted once and every resend reuses it; the host rejects reuse with a changed payload.
- Batches cap at 256 ops and 4 MiB, `clear` is always a batch of one, and an oversized single op ships alone for the host to reject.
- Each op is serialized once at admission and its wire payload and `op_id` are captured then, so a stateful `toJSON` cannot change what is sent; serialization failures settle at admission. The only later change is the counter lift of an unsent batch under ADR-CRDT-STAMPS-human-ops-stamp-above-what-they-have-received.
- Admission is synchronous and delivery deferred to end of tick, so retargeting cannot change pinned identity while N-node edits still batch.
- `opSender` keeps one batch in flight, FIFO, and re-entrant admissions queue behind the current one to keep `base_version` order. The host judges batches in order, so once a later edit's verdict is in every earlier mint has been judged.
- A batch is bound to its workflow id at enqueue and the bound workflow is re-read before every send; an unbound batch settles `unconfirmed` if transmitted, `undeliverable` otherwise. While the tab is inactive the sender parks instead, so a queued delete reaches the same workflow on return.
- `abortIfUnbound` settles only when the binding has changed, so callers with an earlier unbind signal (a refused resubscribe, a retarget) call it at once. A credential refusal calls it after the bridge clears its sent workflow and before `transport.reconnect()` re-binds the same id; `bridge.resubscribe()` re-binds synchronously when its subscribe goes out.
- `abortAll` runs on `doc_reset`, because the draft that caused the reset already carries the ops.
- `abortOps` settles every unsettled batch carrying one of the ids but keeps the Lamport cursors, because later queued batches were minted above them.
- After a batch is resent, a `skipped` op may be a lost first send.
- The sender's failure-report budget (`createReportBudget`) re-arms its window by elapsed time, not by a success.
- A Lamport cursor is kept per workflow and reset only by that document's reset, because the observed sequence reads 0 between subscribe and ack.

## CRDT widget form on the agent wire

- `widgetValuesForm` probes the most specific cause first, so a suppression is reported under the reason that explains it.
- Only enumerable own keys travel as JSON, so an `order` entry for a key that would not be sent is refused.
- Widget serialization precedence is `widget?.serialize ?? stored?.serialize` (`replicatedValueWidget`): a present-but-undefined live flag falls back to stored state, and destructuring defaults let stored state fill fields the live widget omits.

## CRDT debug panel and merge lab

- `CrdtDevPanel` is a flex sibling above the composer, not an overlay, because an overlay covered the submit button.
- Dev-panel strings are script-side and kept out of `src/locales`, so the dev tool never enters the translation surface. `crdtDebugReport.ts` stays free of stores; store reads live in the component.
- The merge lab (`mergeScenarios`) runs the real `applyOps` from the pinned package and mints scenario ops with the real envelope code, so verdicts match production; a descriptive model would drift.
- Merge-lab batching is explicit because the applier aborts the remainder of a batch, and the lab shows a `batch_aborted` tail as "never got a turn", not "refused". Workflows are JSON round-tripped because `structuredClone` throws on Vue proxies.
- `mergeTrace` samples presence and duplicates at each op's own position, because a duplicate and a delete-wins `no-op` can only be told apart from the document before each op.
- The merge lab re-exports the applier's own terms (`writeTarget`, `stampKey`, `ApplyOutcome`) rather than inventing new ones.

## Automatic panel opens

- Closing the Agent panel (`agentPanelStore.close`) or declining the Agent on the consent card ends automatic panel opens permanently: `endAutomaticActivationVisits` (`automaticPanelOpens.ts`) persists `Comfy.AgentPanel.autoOpenEnded`, and `claimAutomaticActivationVisit` and `automaticActivationVisitsComplete` honour it, because reopening after a close or decline reads as the product ignoring the user's answer. This replaces the remaining activation visits of ADR-AGENT-CONSENT-desktop-introduction-response-is-not-consent.
- The top bar entry stays after automatic opens end, so the Agent remains one click away.
- When `Comfy.AgentPanel.autoOpenEnded` cannot be saved, the page still stops opening the panel and reports the failure once.
- Activation-visit funnels lose the second visit for users who close or decline on the first; re-enabling automatic opens for these users needs a new decision, not a counter reset.

## Request failure reports

- An agent REST failure report carries only closed-set values: a route template from `AGENT_REQUEST_PATHS` (ids as placeholders, `/other` as fallback), an error name read off `error.name` against an allowlist (anything else is `other`), a call-site `AgentApiOperation` and the HTTP status. No message, body, raw path or user-scoped id reaches a sink.
- The route is recorded at the REST boundary in a `WeakMap` keyed by the error, so the failing request is named even when one `try` wraps several and the error keeps its identity for the `instanceof` and `status` checks callers branch on, because deriving the operation from the path would give unbounded cardinality and wrapping the error would break `instanceof`.
- Agent failure reports are fingerprinted by error type, route and error name, with status only as a tag, so one failure mode is one alertable issue, because fingerprinting by status splits one problem into many un-alertable issues.
- A new agent endpoint needs a route template and an operation name, or it reports as `/other`. Tests assert exact tags and payloads; loosening them removes the guarantee.

## Approval answer failures

- `answerAsk` answers run-approval and consent cards (`agent_ask`) over REST. The server commits the first answer and replays the stored selection for every later one, and `asks.go` saves the answer before it wakes the turn, so a 500 may mean the answer already landed.
- On a network failure or a 5xx other than 501, `answerAsk` retries once with the same selection after 300 ms, which is safe because the server re-drives the stored selection.
- An answer that still fails ambiguously retires the card and tells the user the outcome is unknown, without the raw server text, because re-offering the card invites a contradictory click that the server silently answers with the first selection.
- With an attached turn, a 15 s grace timer releases the card if `agent_ask_resolved` is lost.
- A click on a rendered card is never a no-op, and nothing that answers a card may leave it on screen with no way to release it, including when its turn was aborted, settled or replaced. Every new answer path must say how the card is released on success, failure and lost resolution.
- Approval state lives in the conversation store and is never rebuilt from a transcript alone, because the server lists an ask as pending until the answer is committed and broadcast.

## Run-mode save ordering

- The server pins a turn's run mode when the turn POST arrives, not when the user pressed Send, and the POST first waits on the cloud-workflow refresh, so a run-mode save in `agentRunModeStore` waits for the send gate while `isSending`, because applying the new mode optimistically and sending at once would re-authorize a turn already sent under the old mode.
- `useAgentSendGateStore` counts messages on their way to the server, from before `prepareWorkflow()` is awaited in `sendMessage` until the POST settles, however it settles, keyed on the send rather than the draft, because New Chat and thread switches stash a turn whose POST keeps running.
- Only the latest run-mode pick parked on one hold is sent, and the pick is shown with its own spinner, not applied optimistically. A parked save has no timeout of its own, because one would reject the user's change.
- The gate's `begin()` returns a release that also fires after `MAX_HOLD_MS`, derived from the request timeouts in `packages/api-client/src/apiTimeouts.ts`, because once response headers arrive the mode is already pinned and a stalled body must not lock the control forever. Changing those timeouts moves `MAX_HOLD_MS`.
- The send-gate ordering does not cover the first-send consent wait, pre-timer steps still pending at the backstop, client-side header timeouts or network errors, or writes from another tab. Anything that must not overtake a sent message has to use the send gate.

## E2E fixtures and harness

- `HumanOpsHost` `apply` runs a human `doc_ops` batch through the real applier and answers like the relay; `hold` keeps it in flight.
- The fake host's client-batch envelope check (`parseWireOps`) is frame-blind, because `doc_subscribe` may omit `ops`; the `doc_ops` non-empty and unique-`op_id` rules live in `isValidDocOpsBatch`.
- The ID-collision harness duplicates through the real "Duplicate" context-menu action so the colliding id is minted by production code; `applyWire` acks with the real applier verdict, and the desync repro withholds the correction by not calling `deliver`.
- The autogrow hand-wired-link fixture pre-places later sources so `connect` needs no `add_node` round trip; in the spare-input fixture the document carries only the linked slot.
- `resyncWidget` pushes a `doc_update` resyncing one widget to its document value, the same effect as a stale echo, reconnect resync or reconcile, so a test can race it against a keystroke.
- The new-chat mock lets the first turn fall through to the harness; later turns ack with the posted `workflow_id` or `FRESH_WORKFLOW_ID`.
- Clearing a live widget's `serialize` to `undefined` with the key present models a spread-built widget, so the minter must fall back to stored state.
- `parkOnApproval` leaves the row `streaming` with `pending_ask` and pushes no frame, modelling an `agent_ask` lost to a dropped socket.
- `decodeAudioLikeAPreview` copies the shape of `decodeAudioSource` without calling it, so it clears Web Audio, not the whole player.
- `minimizePanel` removes the dock and unmounts `AgentPanelRoot`; the websocket stays open.
- `AgentPanel.resizeTo` measures the panel root by default, because Agent container queries resolve against it.
- `Topbar.openBlankTabAndReturn` forces the CRDT follower to unbind and rebind against the original workflow.
- `topbar/workflowTabSwitchKeepsAddedNodes.spec.ts` runs without an Agent follower and is the baseline for `agentHumanAddTabSwitch.spec.ts`.
