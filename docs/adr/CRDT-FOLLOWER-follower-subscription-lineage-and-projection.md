# ADR-CRDT-FOLLOWER-follower-subscription-lineage-and-projection: Follower Subscription, Lineage, and Projection Invariants

Date: 2026-12-05

## Status

Accepted

## Context

The CRDT follower (`useAgentCrdtFollower`, `LayoutFollowerBridge`, `AgentCrdtDocLifecycle`, `DocFrameClient`, `schemaGuard`, under `src/workbench/extensions/agent/crdt/`) subscribes to the bound workflow's document over the doc relay, projects it onto the live LiteGraph canvas, and mints human edits back as wire ops. Its protocol rules and races lived in code comments in the follower sources, its unit tests and fixtures, and the browser specs under `browser_tests/tests/agent/`. These records were moved out of code comments when the repository adopted a no-comments policy. They extend ADR-CRDT-FOLLOWER-in-app-agent-crdt-follower-and-distribution-resolved-boundaries, ADR-CRDT-FOLLOWER-bounded-ack-timeout-retry-for-unacknowledged-doc-subscribe and ADR-CRDT-FOLLOWER-the-workflow-document-owns-the-follower-session.

## Decision

### Subscription lifecycle and frame protocol

#### Composition and lifetime

- The composition root injects the renderer-owned layout port; follower core does not import renderer or LiteGraph values.
- The op producer and follower sessions live for the page; panel close cannot stop them (`retainDocOpMinterForPage`, `retainAgentFollowerSessionsForPage`).
- The background subscription is suspended while the bound tab is inactive, so reopening catches up only after `activeState` hydrates the stores.
- `boundRootGraphId` reads the bound workflow's serialized root id, which `beforeLoadNewGraph` persists before the shared graph is rewritten.
- Teardown runs every cleanup and never re-throws (Vue re-throws in dev and aborts unmount).

#### Subscription lifecycle (`AgentCrdtDocLifecycle`)

- The doc id is persisted per tab in sessionStorage with a page-load nonce and a 5-minute sliding TTL so an in-page remount can rebind. A full reload never rebinds; a duplicated tab gets a new nonce (FEC-5). The TTL is re-stamped at most every half TTL.
- A server refusal (`doc_subscribed {ok:false}`) is retried with bounded exponential backoff, because transport reconcile cannot fix a delivered frame.
- Unanswered subscribes time out at 15 s. The third timeout reopens the socket once when a reconnect transport is supplied; if the reopened socket stays silent through another three timeouts, or no reconnect is available, the give-up is terminal and counts against the refusal budget. Each timeout also spends a retry from the budget refusals use, so a subscribe sent after that budget is spent gives up on its first timeout without reopening the socket. A latch prevents the stale probe or reconcile from making this unbounded; only confirm, reconnect, retarget, or a manual `retry()` whose resubscribe goes out release it.
- The stale-channel probe calls `resubscribe()`, not `reconcile()`, because intent equals reality on a stale channel. The fast catch-up grace is used once per gap episode.
- A refusal after a confirm, before the next send, is a late answer to an older attempt and is discarded unless it invalidates the subscription.
- Permanent refusals notify once per workflow episode; reconnect resets budgets but not the notified workflow. A permanent give-up clears any armed retry. `unsupported` never notifies (the surface is off for the deployment). Notification happens after held-op cleanup.

#### Bridge (`LayoutFollowerBridge`)

- Semantic and layout state are separate Y.Docs; the bridge never writes the layout store.
- Subscription intent and transport reality are separate fields; the single-field version blocked every retry after a send failed before the socket opened.
- The follower doc is re-minted only on a lineage break (`doc_reset` or subscribing to a different workflow), otherwise two workflows' histories merge (FEB-5). `follower_replaced` is dispatched even when the send cannot leave a closed socket, and consumers rebind on their own intent.
- The relay joins fan-out before it acks, so exactly one frame at the ack seq bypasses the stale check.
- An ack at seq 0 with nothing applied means no document exists yet (`isPreMintBaseline`); documents mint at turn start from the canvas.
- Teardown always detaches listeners and destroys the doc even if unsubscribe fails.

#### Frames and schema

- `send` never throws; "not connected yet" is a normal state and callers reconcile on the boolean.
- `followerDoc.applyRemoteUpdate` decodes the whole update first so apply is all-or-nothing.
- Base64 must be canonical (`atob` is lenient). The encoded-field cap matches cloud's `MaxDocFrameB64Len`. The awareness size check is defence in depth; Go HTML-escapes, so the server count is stricter.
- Effect-frame actors are advisory and dropped if malformed. `applied`/`skipped` absent means empty (omitempty). An omitted `lineage_seq` on an accepted ack is lineage 0.
- `doc_reset` carries no payload; fresh state arrives through normal catch-up.
- Read-time schema gate (KA-11): the document must declare exactly the build's `SCHEMA_VERSION`, read via the package's public API; a missing version fails. The follower never calls `migrate()` because it must not write the shared doc.
- Own echoes (same actor, not catch-up) are merged into the doc but not re-applied to the graph. Confirmed human deletes are kept pending until their effect frame arrives.
- `appliedLive` excludes catch-up frames, because a canvas-sync baseline would otherwise read the catch-up as its own update. Outcome counters are disjoint and counted where each outcome is decided.

### Subscription and lineage rules

**First open re-drives intent.** `api` dispatches `reconnected` only on a reconnect. On the first socket open, the composition root calls `reconcile()` on socket activity so a subscribe attempted before the socket opened is not lost.

**One follower retargets.** `AgentPanelRoot.vue` creates a single follower and drives it with the reactive bound workflow. Frames for a workflow the follower has left are counted and dropped. Collected changes are applied when the active binding is established, because activation does not change graph identity and does not re-trigger the readiness watcher.

**Lineage switches start fresh.** A new lineage drops the old document wholesale. The new subscribe carries the fresh document's empty state vector, never the old one, which would make the host compute a meaningless delta.

**Refusals clear send state first.** The bridge clears send reality before it re-dispatches a refusal, because `onSubscribed` calls `sender.abortIfUnbound()` synchronously. Cleanup that could strand held or in-flight ops runs before consumer code such as the toast store is notified.

**Schema gate fails closed and can recover.** A document whose schema this build cannot read is never projected, and the failure is reported as a schema error, not as "disconnected". A later valid frame on the same lineage merges and clears the gate.

**Tab-switch deletes are held, not dropped.** `opSender` binds a batch to its workflow id at enqueue time and checks it again at transmit time. A tab switch suspends sending without rebinding, so a queued delete is sent to the same workflow on return. Reactivation applies only what the doc collected, so a node with a pending human delete is not recreated.

**Host-minted fixture bytes.** `docHostMintedSink` is checked in as bytes minted by the cloud doc-host's comfy-multi-player, not produced by a `mint()` call. Same-build minting cannot observe host/client schema skew. Regenerate the fixture when the cloud pin changes.

### Invariants pinned by agent browser tests

#### Client-only state is never replaced from the document

The document does not carry an autogrow group's spare slot, a node colour, a manual title, or nodes the document has never heard of. A subscribe catch-up merges into the canvas and has no authority over such state. Rebinding a tab applies only the changes collected while the tab was inactive, not a full snapshot replay. The follower leaves a live node's input list alone and applies `connect` through `LGraphNode.connect`, so autogrow hooks keep the spare slot. A slot's link is tracked by array index in `linkStore`, and `getInputLink` indexes the full `inputs` array. Any apply that rewrites `inputs` from the document's view alone would relabel hand-wired links. Saved documents address inputs by index, so growing an autogrow group must not retarget wires below it. A hand-added node whose `add_node` is unacknowledged survives the first catch-up after reload.

#### Resets and lineage

The backend mints a workflow's document lazily on the first agent turn (`ensureDoc`, actor `system:mint`) and sends a `doc_reset` with no `doc_update`. A reset only arms the next frame to replace the graph (`AgentCrdtProjection.replaceOnNextFrame`), so nodes stay on screen until the new lineage's first frame lands. The bridge drops a reset received before the follower subscribed. After dispatching a reset, the bridge resubscribes. A confirmed subscribe without its catch-up arms the short `SUBSCRIBE_CATCHUP_GRACE_MS` probe, not only the 30s stale probe. A subscribe that is never answered is retried on the same lineage after the ack timeout. Documents minted before lineage tracking are at lineage 0, which the host's `omitempty` ack encodes by omitting `lineage_seq`. The read-time schema gate re-checks every merged frame, so a later frame that repairs `meta.schema_version` un-latches it.

#### Rendering stability

`GraphCanvas` keys node components by `nodeData.id`. Keying by anything unstable remounts every node when a new lineage is applied and restarts media playback. Agent writes never move the user's camera. The first frame after a subscribe is a resync and never repositions nodes, so a template insert must arrive after the catch-up has been applied to be placed beside existing content.

#### Concurrent writes to one register

A widget register is one last-writer-wins value. `LocalWidgetWrites` holds a remote frame's value for a register while a local write to it is in flight. The follower recognises its own echoes (`isOwnEcho`) and does not reapply them. `opSender` keeps one batch in flight and sends batches in order, and the host judges them in order. Once a later edit's verdict is in, every earlier mint has been judged. The minter collects one tick's intents synchronously into one batch. The document binding outlives the turn: `shouldMint` checks only the flag, the binding and teardown, so typing into an agent-created widget while the agent is idle still round-trips. In `'crdt-disjoint'` mode, mint ids are unordered random values, so a new node is found by set difference, not by largest id.

#### What the minter sends

A canvas rename mints `set_node_field`, which is in the frozen op vocabulary, as is `mode`. The minter strips `flags.ghost`, and an inbound `add_node` carrying `ghost: true` must still produce a selectable node. The private `__incarnation` key must not leak into a pasted `add_node`. Widget serialization precedence is `widget?.serialize ?? stored?.serialize`, so a present-but-undefined live flag falls back to the store and ephemeral widgets such as `$$node-text-preview` and `preview_text` are never minted. `PreviewAny` has no widget inputs, so `preview_text` can only be `unknown_widget` to the host. Uncatalogued classes keep positional `widgets_values`, which the applier stores opaquely. A catalog shorter than a dynamic combo's sub-widgets stores overflow under `_extra_N`. The follower's widget write always assigns `widget.value`, because a `DynamicCombo` getter already reports the new value and its setter mounts sub-widgets. When a class repeats a widget name, the follower addresses the register of the widget it kept and refuses the other.

#### Wire batches

The client parser never filters a batch member by member. A malformed or deferred entry such as `reset_doc` either travels in place to `applyOps`, which produces the real abort-remainder verdict, or the whole frame is rejected as `invalid_frame`. The cloud relay also rejects an empty `doc_ops` batch or duplicate `op_id`s before the applier runs, so such a batch never mutates the document. `insert_workflow` ids are remapped by the applier (`remapInsertedWorkflowIds`) and never appear on the canvas as sent.

## Consequences

- Changes to the follower must keep retries bounded, notifications deduplicated, and lineages separate. Remaining same-tab rebind exposure is tracked as an issue.
- Subscription code must survive a socket that is not yet open and must never mix lineages. Fixture bytes must be refreshed with the multiplayer pin.
- Follower changes must keep these specs green without weakening them. Moving the follower to full-snapshot reconcile, unstable list keys, or eager reset sweeps would reintroduce reported bugs (spare-slot loss, blank canvas during runs, media restarts). Changes to the frozen op vocabulary or relay validation need a matching update here.
