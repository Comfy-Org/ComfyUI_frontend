# ADR-CRDT-FOLLOWER-0087: Follower Subscription, Wire Contract, and Projection onto the Live Graph

Date: 2026-12-05

## Status

Accepted

## Context

The CRDT follower (`useAgentCrdtFollower`, `LayoutFollowerBridge`,
`AgentCrdtDocLifecycle`, `DocFrameClient`, `schemaGuard`, `AgentCrdtProjection`,
`DocChangeCollector`, `LiveGraphApplier`, `LocalWidgetWrites`, the subgraph
follower and the rejected-op helpers, under
`src/workbench/extensions/agent/crdt/`) subscribes to the bound workflow's
document over the Go doc relay and projects it onto the live LiteGraph graph.
The document comes from comfy-multi-player (cmp), pinned in this repository,
whose storage shapes differ from LiteGraph's. The debug panel and merge lab
(`CrdtDevPanel`, `mergeScenarios`, `mergeTrace`) show testers what the
follower and applier do.

These decisions were recovered from code comments in the comment purge. They
extend ADR-CRDT-FOLLOWER-0025 (what the follower does with a frame),
ADR-CRDT-FOLLOWER-0035 (subscribe ack timeout), ADR-CRDT-FOLLOWER-0052 (the
session owns the replica), ADR-CRDT-RECOVERY-0029 (gap replay),
ADR-CRDT-RECONCILE-0035 and ADR-CRDT-INPUTS-0030. The outbound side (minting
and sending human edits) is in "Human Edit Minting, Addressing, and Sending"
(ADR-CRDT-WRITE-0088).

## Decision

### Composition and lifetime

- The composition root injects the renderer-owned layout port; follower core
  does not import renderer or LiteGraph values.
- The op producer and follower sessions live for the page; panel close cannot
  stop them (`retainDocOpMinterForPage`, `retainAgentFollowerSessionsForPage`).
- `AgentPanelRoot.vue` creates a single follower and drives it with the
  reactive bound workflow. Frames for a workflow the follower has left are
  counted and dropped.
- The background subscription is suspended while the bound tab is inactive.
  Reopening catches up only after `activeState` hydrates the stores, and
  applies only the changes collected while the tab was inactive, not a
  full-snapshot replay. Collected changes are applied when the active binding
  is established, because activation does not change graph identity and does
  not re-trigger the readiness watcher.
- `boundRootGraphId` reads the bound workflow's serialized root id, which
  `beforeLoadNewGraph` persists before the shared graph is rewritten.
- Teardown runs every cleanup step and never re-throws (Vue re-throws in dev
  and aborts unmount). The bridge always detaches listeners and destroys its
  doc, even if unsubscribe fails.
- **First open re-drives intent.** `api` dispatches `reconnected` only on a
  reconnect. On the first socket open the composition root calls
  `reconcile()` on socket activity, so a subscribe attempted before the socket
  opened is not lost.

### Subscription lifecycle (`AgentCrdtDocLifecycle`)

- The doc id is persisted per tab in sessionStorage with a page-load nonce and
  a 5-minute sliding TTL, so an in-page remount can rebind. A full reload never
  rebinds; a duplicated tab gets a new nonce (FEC-5). The TTL is re-stamped at
  most every half TTL. This is a remount aid only; replica continuity across a
  panel close belongs to the session registry of ADR-CRDT-FOLLOWER-0052.
- A server refusal (`doc_subscribed {ok:false}`) is retried with backoff
  because transport reconcile cannot fix a delivered frame. A refusal arriving
  after a confirm, before the next send, is a late answer to an older attempt
  and is discarded unless it invalidates the subscription.
- The stale-channel probe calls `resubscribe()`, not `reconcile()`, because
  intent equals reality on a stale channel. The fast catch-up grace
  (`SUBSCRIBE_CATCHUP_GRACE_MS`) is used once per gap episode: a confirmed
  subscribe without its catch-up arms that short probe, not only the 30 s
  stale probe.
- Permanent refusals notify once per workflow episode; a reconnect resets
  budgets but not the notified workflow. A permanent give-up clears any armed
  retry. `unsupported` never notifies, because the surface is off for the
  deployment.
- **Refusals clear send state first.** The bridge clears send reality before it
  re-dispatches a refusal, because `onSubscribed` calls
  `sender.abortIfUnbound()` synchronously. Cleanup that could strand held or
  in-flight ops runs before consumer code such as the toast store is notified.
- The ack-timeout retry, its budget and its latch are in
  ADR-CRDT-FOLLOWER-0035.

### Bridge (`LayoutFollowerBridge`)

- Semantic and layout state are separate Y.Docs; the bridge never writes the
  layout store.
- Subscription intent and transport reality are separate fields. A single
  field blocked every retry after a send failed before the socket opened.
- The follower doc is re-minted only on a lineage break (`doc_reset` or
  subscribing to a different workflow); otherwise two workflows' histories
  merge (FEB-5). A new lineage drops the old document wholesale and its
  subscribe carries the fresh document's empty state vector, never the old one,
  which would make the host compute a meaningless delta. `follower_replaced`
  is dispatched even when the send cannot leave a closed socket, and consumers
  rebind on their own intent.
- An ack at seq 0 with nothing applied means no document exists yet
  (`isPreMintBaseline`). The backend mints a workflow's document lazily on the
  first agent turn from the canvas (`ensureDoc`, actor `system:mint`) and
  sends a `doc_reset` with no `doc_update`.
- **Resets only arm a replacement.** A reset arms the next frame to replace the
  graph (`AgentCrdtProjection.replaceOnNextFrame`); nothing is cleared before
  the new lineage's first frame lands, so nodes stay on screen meanwhile. The
  bridge drops a reset received before the follower subscribed, and
  resubscribes after dispatching one.

### Frames and schema

- `send` never throws; "not connected yet" is a normal state and callers
  reconcile on the boolean.
- `followerDoc.applyRemoteUpdate` decodes the whole update first, so apply is
  all-or-nothing.
- Base64 must be canonical (`atob` is lenient). The encoded-field cap matches
  cloud's `MaxDocFrameB64Len`. The awareness size check is defence in depth;
  Go HTML-escapes, so the server count is stricter.
- Effect-frame actors are advisory and dropped if malformed.
- `doc_reset` carries no payload; fresh state arrives through normal catch-up.
- **Read-time schema gate (KA-11).** The document must declare exactly the
  build's `SCHEMA_VERSION`, read through the package's public API; a missing
  version fails. The follower never calls `migrate()`, because it must not
  write the shared doc. A document this build cannot read is never projected
  and is reported as a schema error, not as "disconnected". The gate re-checks
  every merged frame, so a later valid frame on the same lineage that repairs
  `meta.schema_version` merges and clears it.
- Confirmed human deletes are kept pending until their effect frame arrives.
- `appliedLive` excludes catch-up frames, because a canvas-sync baseline would
  otherwise read the catch-up as its own update. Outcome counters are disjoint
  and counted where each outcome is decided.
- **The client parser never filters a batch member by member.** A malformed or
  deferred entry such as `reset_doc` either travels in place to `applyOps`,
  which produces the real abort-remainder verdict, or the whole frame is
  rejected as `invalid_frame`.

### Relay and applier wire facts

Relay or applier changes to any fact below are breaking changes to the
follower and sender. Conformance tests run against the pinned package so a pin
bump surfaces them.

- **Subscribe ordering.** `handleDocSubscribe` joins the fan-out, then acks
  with `seq=N`, then sends a catch-up at that same `N`. Live `N+1` can overtake
  the ack. Exactly one frame at the ack's seq bypasses the stale check, because
  it is the only frame with what the state vector lacked. An ack never rewinds
  an applied baseline. Without a following `doc_update`, the ack's seq becomes
  the outbound base version.
- **`omitempty` fields read as empty, never as malformed.** A seq-0
  `doc_subscribed` ack has no `seq`. An omitted `lineage_seq` on an accepted
  ack is lineage 0, which is also where documents minted before lineage
  tracking sit. Rejections carry neither `applied` nor `skipped`, a fully
  applied batch has no `skipped`, and a full redelivery has no `applied`.
  Awareness frames omit an empty `state`, and `null` also counts as absent.
- **Applier outcomes.** Every submitted op gets an outcome. The unprocessed
  tail of a failed batch is `rejected/batch_aborted`, which the sender's
  reconcile keys on; reconcile resends the batch minus the failed op with the
  same `op_id`s. A write to a missing node is `no-op` (delete-wins), never an
  error. Equal stamps are tie-broken by actor id on every replica. A clear is
  minted against a later observed seq so it does not lose to a same-base add.
  `reset_doc` stays outside `GraphOperation`, enforced at compile time.
- **Relay validation.** The cloud relay rejects an empty `doc_ops` batch or
  duplicate `op_id`s before the applier runs, so such a batch never mutates
  the document.
- **Rejections.** Widget-write rejections match on `code`, never `message`.
  `op_id` is optional on a failure, and the failing op is then resolved by
  index; when both are present, the minted `op_id` wins as defence at the
  trust boundary. Frontend-only classes (Note, custom Get/Set, blueprint hosts
  with promoted widgets) are absent from the pinned catalog, so the host
  rejects their `add_node`.
- **Repeated widget names.** Schema v5 stores one register per occurrence of a
  name in a class's widget order; v4 stored one per name. The `dup#N`
  occurrence mapping is pinned, so a pin change that remaps occurrences fails
  loudly.
- **Host-minted fixture bytes.** `docHostMintedSink` is checked in as bytes
  minted by the cloud doc host's comfy-multi-player, not produced by a
  `mint()` call, because same-build minting cannot observe host/client schema
  skew. Regenerate it when the cloud pin changes.

### Projection

- **Collection.** Y observers fire synchronously in `applyRemoteUpdate`, so
  each frame sees its own changes; changes stay collected until a graph
  exists.
- **Remote provenance is synchronous.** It covers only the synchronous graph
  operation. Callback work queued past it is a separate local edit.
- **Synced fields.** Only title, mode, flags, properties and similar fields
  sync; slots follow links and layout stays local. `flags.ghost` is never
  document state, and an inbound `add_node` carrying `ghost: true` still
  produces a selectable node.
- **Local write holds.** `LocalWidgetWrites` holds a frame's value for a
  register with an in-flight local write until the document shows the local
  value or the write settles. Only the latest local value per register counts.
  Interior (`path`) writes are not tracked. A dropped own-echo frame settles
  holds against the document.
- **Rejected batches.** Only the registers the rejected ops claimed are
  restored from the document; nodes the document lacks are removed with their
  links. A rejected batch can have an applied prefix (schema §4), shown as
  `partial`. Widget-write rejection copy requires both a widget code and a
  widget-write op, since some codes also apply to `add_node`.
- **Validation.** Node shapes that `configure` maps over unchecked are
  validated. Empty combo option lists are allowed, because the loader accepts
  them. Slot link refs are not validated, because they are discarded.
- **Widgets.** Values are stored by name and projected to the positional order
  `configure` expects. Named entries beat overflow aliases, judged against the
  whole document map; on initial configure the named key beats its positional
  alias, and a later alias-only frame does not overturn it. Apply order is
  live widgets, then aliases, then unmounted names, retried each round. The
  widget write always assigns `widget.value`, because a `DynamicCombo` getter
  already reports the new value and its setter mounts sub-widgets.
- **Repeated widget names on the canvas.** The frontend cannot hold two
  widgets under one name. The second occurrence is refused at registration and
  reported. Writes to its register apply in the document and are skipped on
  the canvas with a report, never sent to the kept widget.
- **Inserted ids carry colons.** cmp's `insert_workflow` remaps node ids to
  `insert:<opId>:<scope>:node:<id>` (`remapInsertedWorkflowIds`), so sent ids
  never appear on the canvas. Widget registration keys on the full id, so
  `stripGraphPrefix` must not cut the id at its last colon.
- **Sizing.** Sizes are floored at `computeSize()` to match every human path,
  or undo records a phantom edit. Pending bounds are measured without writing
  the collapsed-width cache.
- **Telemetry.** Only the actor kind is reported; the rest of the actor string
  identifies a user. Constructor-fallback shells are tracked separately from
  nodes with errors.
- **Debug snapshot.** Read through the package's read-only snapshot API, so
  reporting never creates roots or writable handles.

### Applier: untrusted shapes and subgraph hosts

- **Readers never throw and never reshape.** Subgraph-definition readers run
  inside the frame reconcile, where one unreadable value would stall every
  node. A doc host can place any Y type in a value slot, and `structuredClone`
  throws on Y types, so shared types are read with `toJSON()`. Readers never
  call `Y.Doc.getMap`, which creates the shared type as a side effect.
- **Subgraph definitions.** Document root ids are passed to id dedupe before
  definitions register. `namedValuesRestore` is set only around definition
  configure. `__proto__` keys are filtered. Order registers keep first
  occurrences, like LiteGraph. `promotedNames` is `undefined` when there is no
  definition and `null` when it is unreadable, which fails closed.
- **The definition, not the opaque array, owns the promoted surface.** cmp's
  `applyPromotedHostWrite` deletes the empty `widgets` map and sets
  `__widgets_opaque` in one transaction; the follower treats that as an opaque
  promoted write. A longer opaque array is reported as drift and the current
  value is kept. A shorter one keeps the current value. A Y.Array edited in
  place is still re-read. A malformed opaque payload is skipped. Drift is
  reported once per session, not per frame.
- Initial load registers host widgets under promoted names, never positional
  keys.
- cmp writes host slots only as `grow` claims them, so a missing declared slot
  keeps its live link and is not synthesized as `link: null`. A link
  retargeted onto an undeclared slot is removed live.
- "Already live" means the same node type, so a retyped node, or a host
  retyped to another definition, is rebuilt.

### Client-only state is never replaced from the document

The document does not carry an autogrow group's spare slot, a node colour, a
manual title, or nodes the document has never heard of. A subscribe catch-up
merges into the canvas and has no authority over such state. The follower
leaves a live node's input list alone (ADR-CRDT-INPUTS-0030) and applies
`connect` through `LGraphNode.connect`, so autogrow hooks keep the spare slot.
Saved documents address inputs by index, so growing an autogrow group must not
retarget wires below it. A hand-added node whose `add_node` is unacknowledged
survives the first catch-up after reload.

### Rendering stability

Node components are keyed by node id (ADR-RENDERING-VUENODES-0101), so applying
a new lineage does not remount every node or restart media playback. Agent
writes never take the camera off content the user is viewing; framing an agent
batch on an empty canvas follows ADR-AGENT-VIEWPORT-0062. The first frame
after a subscribe is a resync and never repositions nodes, so a template
insert must arrive after the catch-up has been applied to be placed beside
existing content.

### Debug panel and merge lab

- The panel is a flex sibling above the composer, not an overlay, because an
  overlay covered the submit button.
- Its strings are script-side, kept out of `src/locales`, so the dev tool never
  enters the translation surface. `crdtDebugReport.ts` stays free of stores;
  store reads live in the component.
- The merge lab runs the real `applyOps` from the pinned package, so verdicts
  match production; a descriptive model would drift. Scenario ops are minted
  with the real envelope code. Batching is explicit because the applier aborts
  the remainder of a batch. Workflows are JSON round-tripped because
  `structuredClone` throws on Vue proxies.
- A duplicate and a delete-wins `no-op` can only be told apart from the
  document before each op, so presence and duplicates are sampled at each op's
  own position. The lab shows a `batch_aborted` tail as "never got a turn", not
  "refused".
- The lab re-exports the applier's own terms (`writeTarget`, `stampKey`,
  `ApplyOutcome`) rather than inventing new ones.

## Consequences

- Applier code treats document contents as untrusted shapes; subgraph host
  changes keep promoted names as the identity.
- Remote and human paths must produce the same live state, or undo and change
  tracking diverge.
- Subscription code must survive a socket that is not yet open, keep retries
  bounded and notifications deduplicated, and never mix lineages. Fixture bytes
  are refreshed with the multiplayer pin.
- The agent browser specs under `browser_tests/tests/agent/` pin these
  invariants. Moving the follower to full-snapshot reconcile, unstable list
  keys, or eager reset sweeps would reintroduce reported bugs (spare-slot loss,
  blank canvas during runs, media restarts).
- The merge lab must keep calling the real applier; a reimplementation defeats
  its purpose.
