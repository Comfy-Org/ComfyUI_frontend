# ADR-CRDT-FOLLOWER-0025: In-App Agent CRDT Follower and Distribution-Resolved Boundaries

Date: 2026-08-21

## Status

Accepted (2026-09-24)

Revised 2026-09-24 by
[FE-2504](https://linear.app/comfyorg/issue/FE-2504/agentcrdt-remove-store-first-remote-apply-and-every-reconciliation).
The original 2026-08-21 text decided the follower writes remote state into the
Pinia stores, not litegraph, and the 2026-09-18 amendment blessed
`graphMutations` as durable.
Both are withdrawn; the store-first apply and every reconciliation layer built
on it were deleted. The distribution-boundary decision, the one-way follower
invariant, the human write path, and the product gate map are unchanged and
carried forward below.

Amended 2026-10-12: one agent socket and one credential policy on every
backend replace the distribution-resolved connection module. See
"Amendment (2026-10-12)"; the passages it supersedes are marked.

Amended 2026-10-22 by
[FE-3584](https://linear.app/comfyorg/issue/FE-3584/24-decide-the-local-write-before-echo-contract-and-retire-the-pending):
a local edit is live on the canvas at once and held until its echo or
rejection; the frontend keeps no optimistic overlay. See
"Amendment (2026-10-22)"; the passages it supersedes are marked.

Amended 2026-12-18: a subscribe acknowledgement cannot prove which local
refresh request it answers until the wire protocol carries correlation. See
"Amendment (2026-12-18)".

## Context

The In-App Agent runs server-side and needs to read a user's live workflow and
write graph changes back into the canvas. The agent's doc-host runs the single
authoritative applier (`applyOps` in `@comfyorg/comfy-multi-player`) over a
shared Yjs document, and broadcasts the resulting update to every subscriber.
The frontend's job is to **follow**: integrate that update into the live graph
and re-render. Human canvas edits reach the document only as stamped semantic
`doc_ops` toward that host applier, never as raw Yjs writes.

The frontend is delivered to four product surfaces — **Cloud** (`agent.comfy.org`
and cloud PR previews), **Desktop** (Comfy-Desktop Electron), **Local** (ComfyUI
on the user's own machine — a real product surface, not a dev rig), and
**Dev/ephemeral** (a Vite dev server against a selected backend). The build
models this in `src/platform/distribution/types.ts`
(`Distribution = 'desktop' | 'localhost' | 'cloud'`, `DISTRIBUTION`, `isCloud`,
`isDesktop`), resolved by `vite.config.mts` into the compile-time
`__DISTRIBUTION__` define.

The follower **apply** path has no product-specific graph semantics — every
surface receives the same host-made `doc_update` and applies it the same way.
Only the boundaries around it differ: the transport endpoint (Cloud reaches
the agent through same-origin ingest; Local and Desktop connect directly to
the agent binary) and authentication (every surface uses the unified chain in
`authStore.getAuthHeader()`; Cloud ingest additionally enforces M2M
server-side). The model provider is never a distribution fork. (Superseded
2026-10-12: every surface reaches the agent same-origin; see the amendment.)

### What went wrong with writing the stores first

The first durable follower (`ecsFollowerAdapter` + `graphMutations`, landed
2026-09) wrote remote state into the Pinia domain stores (`nodeDataStore`,
`linkStore`, `widgetValueStore`, `layoutStore`) and expected litegraph to adopt
it afterwards through a materializer. The stores were chosen because the
store migration was replacing the imperative litegraph layer, and because the
applier "runs identically in the Node sidecar" ([#16652](https://github.com/Comfy-Org/ComfyUI_frontend/pull/16652)):
if the frontend and a headless sidecar share one store-shaped model, the
same apply code serves both.

That premise was false in two ways. The sidecar never needed frontend stores:
it runs the same `applyOps` the host runs, over the same Y.Doc, and has no
canvas to project onto. And in the browser the stores were never the source of
truth for the canvas — `LGraph`/`LGraphNode`/`LLink` still owned node
identity, slot arrays, link tables, widget instances, undo, `isModified`, and
every extension callback. Writing the stores first created a second model that
the live graph then had to be reconciled with, and every reconciliation
(snapshot diff, `updateNodeSlots`/`replaceNodeSlots` slot merges, the
`preserveCanonicalState` successor swap in `LGraph.remove`, a
`materializeLinkAdapter` on `LLink`, `RemoteMutationContext` on every store
action, locally-dirty widget tracking) was a patch over one more way the two
models had drifted. The visible symptoms were duplicated nodes after a tab
switch, links stranded at slot `-1`, resurrected human deletes, and echoes of
the user's own edits re-recorded as local changes.

## Decision

**The follower writes the live graph, not the stores.** The frontend follower
is an adapter that replays the host's already-applied document onto the live
`LGraph` through litegraph's graph API, carrying provenance. There is exactly
one applier, and it is not in the frontend.

- **`applyOps` in `@comfyorg/comfy-multi-player` is the shared applier.** The
  frontend imports it (pinned by SHA) for the human write leg's local
  bookkeeping only; op-to-doc semantics and conflict resolution are never
  reimplemented here.
- **The follower writes the graph API, not the stores.** Per delivered frame,
  `DocChangeCollector` records which document nodes, widgets, and links changed;
  `LiveGraphApplier` turns that into `graph.add`, `graph.remove`,
  `node.configure`, `origin.connect(...)`, `graph.removeLink`, and widget
  `setValue` calls on the live `LGraph`. The Pinia stores update as they do
  for a human edit: as a consequence of the graph API, through the same
  litegraph callbacks. No store action takes a remote-context parameter.
- **Provenance is call-carried.** Every remote write runs inside
  `withGraphIntentSource('agent-remote', ...)` (`src/lib/litegraph/src/graphIntents.ts`)
  and `layoutStore.withActor(actor, ...)`. `LGraph.add/remove/_addLink/_removeLink/clear`,
  the widget value setter, and the node `title`/`mode` setters plus
  `collapse()`/`pin()` announce `GraphIntent` events tagged with that source;
  `docOpMinter` mints `doc_ops` only from `local` intents (`set_node_field`
  for the scalar fields, one register per `(node, field)`). Layout
  operations recorded while the applier writes are stamped with the remote
  actor instead of this session's, so layout listeners can tell a remote
  insertion from a local one. Minting no longer keys on layout source.
- **No echo, by construction.** The host echoes every applied `doc_ops` batch
  as a `doc_update` stamped with the sender's actor. `useAgentCrdtFollower`
  drops a non-catch-up frame whose `actor` equals its own
  (`human:<user>:<tab>`) before it reaches the applier, and settles that
  workflow's local-write holds against the document (amended 2026-10-22:
  there is no optimistic overlay). The live graph already holds the edit;
  applying the echo would only re-run the change tracker. The no-echo
  acceptance criterion of the original text is met by this entry-point check
  plus the `agent-remote` source on everything the applier does write.
- **One frame is one change.** The applier brackets each frame in the
  canvas's `emitBeforeChange`/`emitAfterChange`, so a remote batch is one undo
  entry and flips `isModified` once, exactly like a multi-step human edit.
- **Nothing sweeps the live graph against the document.** Every frame is
  applied as the changes it made to the document, recorded by
  `DocChangeCollector` from the follower doc's Yjs events. While no graph can
  take a frame (the workflow's tab is inactive, or the graph has not loaded)
  the collector keeps accumulating; on the active edge, or when the graph
  appears, `AgentCrdtProjection.applyCollected` applies exactly that
  accumulated delta and nothing else. A live node, title, or widget value the
  document never wrote about is never touched, so the local human's in-flight
  edits need no skip list. A `doc_reset` is the one whole-document path: the
  follower doc is replaced and the new lineage's first frame, which carries its
  whole state, is applied in `replace` mode — shared node ids are updated in
  place and live nodes and links the new document lacks are removed. Nothing
  is cleared before that frame, so the backend's lazy first mint (actor
  `system:mint`, whose replacement holds the canvas already on screen) changes
  nothing visible.
- **A refused human batch is put back from the document, register by
  register.** When `doc_ops_result` reports `ok: false`, the follower reverts
  only the ops the host did not apply: `changesForRejectedOps` reads each
  refused op's node, widget, or link key back out of the document and the
  applier settles just those keys (`AgentCrdtProjection.revertRejected`,
  actor `agent-revert`). Ops the host did apply arrive as an echo frame and
  are dropped as such.
- **Layout stays its own frontend-owned Y.Doc**
  ([CRDT-LAYOUT-0003](CRDT-LAYOUT-0003-crdt-layout-intent-and-local-measurement.md)).
  `pos`, pan/zoom, live drags, and groups do not go in the shared semantic doc.
  The applier sets `node.pos` once at insertion (after batch placement,
  [CRDT-PLACEMENT-0035](CRDT-PLACEMENT-0035-agent-inserted-nodes-land-near-existing-content.md))
  and excludes `pos`/`size` from later field sync.
- **The follower never writes the shared doc.** Raw Yjs updates flow host to
  follower one-way only. Human edits go up as `doc_ops` through `opSender`;
  `op_id` is minted once and never regenerated on retry.
- **`LGraph`, `LGraphNode`, `LLink`, and the shared stores stay
  agent-unaware.** The only litegraph-side additions the agent relies on are
  `graphIntents.ts` (a generic provenance-tagged mutation announcement) and
  the `crdt-disjoint` id allocation policy. Anything that only the follower
  would call does not belong on those classes or stores.

```text
 human canvas edit ──▶ graph API ──▶ GraphIntent(local) ──▶ docOpMinter ──▶ doc_ops ──▶ host applyOps
                                                                                            │
                                            ┌── own actor? drop, settle holds ◀──── doc_update ◀──┘
                                            │
 host doc_update ──▶ followerDoc ──▶ DocChangeCollector ──▶ LiveGraphApplier ──▶ graph API
                                                            (agent-remote source,   │
                                                             remote layout actor)   ▼
                                                                          stores + canvas follow
```

### Rejected alternatives

- **Store-first apply with litegraph adoption** (the 2026-08-21 decision and
  its 2026-09-18 amendment). Rejected for the reasons in Context: it creates a
  second model of the graph and an unbounded reconciliation surface. The
  premise that store-first code is shared with a Node sidecar was false; the
  sidecar shares `applyOps`, not the frontend stores.
- **Snapshot-diff into `GraphMutation[]` via a `LitegraphMutator`** (the
  original POC). Rejected earlier and still rejected: it reverse-engineered
  intent from serialized snapshots instead of reading the document's own
  change set.
- **Dedupe echoes by `op_id` set instead of actor string.** Would tolerate a
  future host that coalesces several actors' ops into one update, but the
  host stamps one actor per update today and `op_id`s are not yet carried on
  `doc_update`. Revisit if the wire changes.
- **Whole-graph replace as the mutation primitive.** Clobbers concurrent agent
  edits mid-turn and kills op-log replay.

**Distribution boundaries.** _Superseded 2026-10-12 except for its first and
last rules: one follower with no distribution checks in its apply path or
rendering, and Local and Desktop stay authenticated surfaces (the amendment's
one `isCloud` credential branch replaces delegating to `authStore.getAuthHeader()`)._ Keep one branch and one follower implementation,
with surface differences isolated behind a small distribution-resolved boundary
(rejecting both separate per-surface branches and distribution checks scattered
through the follower core). Introduce a narrow agent connection/configuration
module **when direct-to-agent product wiring is implemented** — it resolves the
agent HTTP/WS base URL (an `AGENT_BASE_URL`-style value), whether the route is
same-origin through cloud ingest or direct to the local/Desktop agent binary,
and credentials by delegating to `authStore.getAuthHeader()`. Use
`DISTRIBUTION`/`isCloud`/`isDesktop` **inside that boundary only**; do not
scatter distribution checks through the follower apply path or rendering, and never
reduce auth to `isCloud` (Local and Desktop are authenticated product
surfaces). Dev-only Vite proxy/credential behavior stays in Vite config and is
never treated as Local product behavior.

_Superseded 2026-10-12._ Today the follower uses the centralized ComfyUI `api` transport (`api.socket`
in `src/scripts/api.ts`), which is already distribution-resolved, so no
`AGENT_BASE_URL` is wired yet; this ADR records the module as the shape to
introduce when the follower stops using `api.socket`.

_Superseded 2026-10-12 (the diagram shows the original module):_

```text
                         compile-time __DISTRIBUTION__
             ┌────────────────────────┼────────────────────────┐
        Cloud build             Desktop build           localhost build
             │                        │                        │
      same-origin ingest       direct agent binary      direct agent binary
             └────────────┬───────────┴───────────┬────────────┘
                          ▼                        │
              distribution-resolved agent module   │
              endpoint + route + unified auth ◄─────┘
                          │
                          ▼   host → follower only
              shared follower APPLY (graph API) / render path
                          │
                          ▼
                        canvas

 All four surfaces ───────────────────────► comfy-api proxy ─► remote model
```

**Enforcement.** Guard these boundaries with the centralized `assert(cond, msg)` from
`src/base/assert.ts` (DEV throws, prod reports to Sentry); the message must
name the broken invariant and link this ADR. The `.agents/checks/follower-boundary.md`
profile flags direct shared-doc mutation, follower-side store writes, a second
applier, reconciliation passes, `op_id` regeneration, and layout fields in the
semantic doc. Keep the op-layer package DOM/litegraph-free via the import-graph
guard.

## Consequences

### Positive

- One model of the graph. The live `LGraph` is the canvas's source of truth
  for both human and remote edits; the stores derive from it the same way in
  both cases, so there is nothing to reconcile.
- Remote edits get undo, `isModified`, extension callbacks
  (`onAdded`, `onRemoved`, `onConnectionsChange`, `onConfigure`,
  `onWidgetChanged`), autogrow, and slot realignment without follower code,
  because they run the same code a human edit runs. One exception, found in
  production: a dynamic input slot the host grew (`connect` with a `grow`
  payload) has no live counterpart, and autogrow is driven by
  `onConnectionsChange` on a slot that already exists, so there is no connect
  to trigger it and the link resolved to slot `-1`. The applier grows the
  group itself before connecting (`growAutogrowInput`), the read-leg mirror of
  the grow op `docOpMinter.mintConnect` already mints on the write leg.
- Litegraph and the stores carry no agent-specific hooks; the agent extension
  is deletable without touching them.
- One shared apply/render path means shared fixes and tests protect all four
  surfaces at once; distribution conditionals stay auditable in one layer.

### Negative

- Every graph mutation must go through `LGraph.add/remove/_addLink/_removeLink`
  or the widget value setter. A new mutation path that bypasses them emits no
  `GraphIntent`, so the minter never sends it and the applier's provenance
  scope never labels it.
- Provenance is ambient (a synchronous innermost-wins scope), not a parameter.
  Asynchronous work started inside an `agent-remote` scope and completed later
  is attributed `local`. The applier does no asynchronous work today.
- Echo detection keys on the actor string. Two tabs of one user are two actors
  (`tabId` is part of the actor), so a second tab applies the first tab's edits
  as remote, which is correct; but a host that ever coalesces actors would
  defeat the check.
- Widget "locally dirty" protection moved from the store-first layer to
  `localWidgetWrites`: the projection notes each top-level `set_widget` the
  human mints and the applier skips a remote write to that register while the
  document value still differs from the pending local value. The hold lifts on
  the first frame whose value equals the local one (the echo), or when the op
  settles by any outcome carrying that value, or on a lineage reset. Trade: if
  the human stops typing before the agent's write lands, the live widget keeps
  the human's text while the document holds the agent's value until any later
  write to that register; the document still resolves last-writer-wins.
  Interior (`path`) widget writes are not held. A page reload still replays the
  whole document over an empty graph, so a field outside the op vocabulary
  (node color) reverts there.
- _Superseded 2026-10-12 (see the amendment's remaining risk)._ The largest
  distribution risk is unchanged: accidental cloud coupling in the
  same-origin `/ws` transport. Boundary tests plus at least one
  browser-observable E2E per shipping topology are required.

## Human write path (amended 2026-08-22, unchanged by the 2026-09-24 revision)

Concurrent human+agent co-editing of one shared doc is the product goal, so the
write path ships with the follower. The frontend adds, all on the critical
path:

1. **Mutation-to-op minting** — `docOpMinter` listens to `GraphIntent` events
   with `source === 'local'` and mints semantic ops stamped
   `[base_version, actor, op_id]`; `op_id` is minted once and never regenerated
   on retry.
2. **`doc_ops` sender** — `opSender` sends stamped ops with `base_version`
   tracking; retries re-send the same op. A paused tab parks batches rather
   than dropping them ([CRDT-WRITE-0035](CRDT-WRITE-0035-hold-pending-human-ops-across-tab-suspension.md)).
3. _Superseded 2026-10-22 by the local-write hold; see the amendment._
   **Optimistic overlay** — pending local ops are presentation-only, cleared on
   _effect_ (the echoed `doc_update`, which the follower recognises by actor),
   never encoded as a Yjs update or merged into the shared doc.
4. **Echo-attribution guard** — the own-actor drop at the follower entry plus
   `agent-remote` provenance on everything the applier writes.

## Amendment (2026-09-26): re-minting a document the host refuses as stale-schema

One narrow exception applies to "the follower never sends the whole graph." If
the host cannot read a stored document because it uses an older schema, and the
subscribe advertised `supports_reseed`, the host refuses with
`stale_schema_reseed_required`. The follower may answer each refusal once with a
`doc_reseed` frame containing the bound tab's serialized canvas (the same
content a prompt posts as its draft).

This is recovery rather than a whole-graph edit: the host rechecks the document,
compare-and-swaps the exact refused sequence, remains the only Yjs writer, and
announces a new lineage for ordinary catch-up. The on-screen canvas is required
because the server projection can lag human edits. `LayoutFollowerBridge.reseed`
enforces that the refusal matches the current workflow and can be answered only
once. A retryable reseed result permits another answer only to a fresh refusal
produced by the bounded subscribe backoff. After a successful or conflicting
reseed resets the lineage, another refusal cannot be answered until the
replacement subscription is confirmed, the transport reconnects, or the user
retargets. All other whole-graph sends remain rejected.

## Product gate and developer diagnostics (amended 2026-09-12)

The runtime product flag, not a build flag, controls follower transport. The
source of truth is `agentPanelStore.enabled`, also consumed by the docked panel
and the doc-op minter. `useAgentCrdtFollower` observes that store: disabled
means no client, applier, subscription or operation sender; enablement starts
one scoped follower; revocation synchronously disposes it, including listeners,
retries and graph watchers. Re-enabling starts a new lifetime against the
current workflow.

```text
/features agent-in-app-experience ─┐
existing development override ──┴─> agentPanelStore.enabled
                                      ├─> docked panel mount
                                      ├─> follower lifetime / transport
                                      └─> doc-op minting

crdtDebug URL / saved choice ─> diagnostics resolver ─┐
agentPanelStore.enabled ──────────────────────────────┴─> debug panel

host document updates ─> follower ─> live graph API ─> stores / canvas
human semantic operations ─> host applier (never raw shared-doc writes)
```

`src/extensions/core/agentPanel.ts` now obtains the product flag from the
general `useFeatureFlags` pipeline, backed by the server-evaluated `/features`
payload; `utils/postHogFlagSource.ts` has been removed. It retains the existing
development-mode override and settles the panel gate separately from flag
enablement. The follower continues to consume the same store rather than adding
a second server-feature reader.

| Surface       | Product transport control                               | Diagnostics                                              |
| ------------- | ------------------------------------------------------- | -------------------------------------------------------- |
| Cloud         | `agentPanelStore.enabled`                               | Existing production-hostname denial on `cloud.comfy.org` |
| Desktop       | Same store; no distribution bypass                      | Existing `crdtDebug` resolver                            |
| Local ComfyUI | Same store; no distribution bypass                      | Existing `crdtDebug` resolver                            |
| Dev/ephemeral | Same store, including the existing development override | URL-controlled; existing development default retained    |

`?crdtDebug=1` enables diagnostics on allowed hosts; `?crdtDebug=0` disables
them. Diagnostics cannot enable follower transport, and disabling diagnostics
does not disable product transport. The debug panel consumes a read-only
snapshot callback; the `doc_update` dev event carries an `echo` flag for frames
dropped as own echoes.

This frontend gate is not a server authorization boundary. No Local or Desktop
transport is claimed operational solely because its feature gate is enabled.

## Amendment (2026-10-12): one agent socket on every backend

This supersedes the "Today the follower uses `api.socket`" paragraph and the
`/ws` risk bullet above. The follower no longer uses `api.socket`. Cloud ingest
and the local agent now serve the same contract, so the connection module
described above is not needed:

- **One socket.** Agent events and document frames share
  `/api/agent/events`. Its path comes from `api.apiURL`, as every agent REST
  path does. The transport has no distribution branch.
- **Identity from the backend.** Ops carry `human:<user_id>:<tab>` with the id
  from `GET /api/agent/identity`. The Firebase uid is not the backend user id
  for identity-mapped accounts.
- **Credential, one `isCloud` branch.** In the cloud, agent REST requests
  authenticate through `fetchApi` alone, and the socket takes the auth params
  `/ws` uses (`api.socketAuthParams`: the session cookie with `workspace_id`,
  or the cloud token; no socket when no one is signed in). Ingest prefers a
  header credential over the session cookie, so adding the user's own header
  there would move a request out of its workspace. Off-cloud, `fetchApi`
  attaches nothing, so REST requests carry the active workspace's token
  (`getWorkspaceAuthToken`, the credential `queuePrompt` uses) and the socket
  carries the same credential as `?token=`; a running turn re-sends it. Model
  calls and the runs the local agent starts then bill the active workspace, as
  on cloud. An API-key session sends its key. A signed-in session whose
  workspace token is missing or fails to mint fails closed
  (`getWorkspaceAuthTokenOrThrow`): the request errors and the socket retries.
  The personal session is never sent in its place, because that session is
  what comfy-api bills through the legacy funds check. A signed-out user sends
  nothing.
- **Development exception.** In development mode, a signed-out send skips the
  sign-in dialog only when the dev proxy injects `DEV_AGENT_COMFY_TOKEN`. Vite
  tells the browser so with the build-time flag
  `VITE_DEV_AGENT_PROXY_CREDENTIAL`; the token itself stays in the proxy.

Rejected: the distribution-resolved connection module above, an
`AGENT_BASE_URL` resolving same-origin ingest in the cloud and the agent
binary directly on Local and Desktop. Both backends now serve the same paths
behind the ComfyUI origin, so the module would have nothing to resolve. Also
rejected: keeping `/ws` in the cloud and adding a second socket for the local
agent, which keeps two transports in the follower.

Accepted cost: Local and Desktop product wiring is still unshipped (the panel
mounts only in cloud bundles and the standalone harness), and Global Settings
still picks its URL and header on `isCloud`.

The remaining risk is the agent socket itself. The Playwright agent suites
serve chat and document frames on `/api/agent/events` from a fake host
(`AgentFollowerHostSocket`); none runs against ingest or the local agent in
CI, and the `@agent-harness` smoke needs the local harness. At least one
browser-observable E2E per shipping topology is still required.

## Amendment (2026-10-22): a local write is live, held, and never shadowed

This supersedes item 3 of "Human write path" and the overlay wording in the
no-echo rule. It states what happens to a human edit between the moment the
user makes it and the moment the host answers for its op.

- **Live at once.** The edit is on the canvas as soon as the user makes it,
  because the user made it on the live graph. The live graph is the only copy.
  No shadow, overlay, pending-op ledger, or presentation layer holds a second
  copy of node or widget state, keyed by op id or otherwise.
- **Held until its echo or rejection.** While a top-level `set_widget` is in
  flight, `holdsLocalWrite` (`LocalWidgetWrites`, owned by
  `AgentCrdtProjection`) keeps any frame's value for that register off the
  canvas, so the canvas shows one value: the local one. The hold ends when the
  document holds the local value (the echo), when the op settles by an outcome
  carrying that value, when `revertRejected` reverts the op, or on a lineage
  reset. `revertRejected` ends the holds of the ops it reverts before it reads
  their registers back from the document, so a rejection shows the document's
  value even when a conflicting frame was held back meanwhile; the rejection
  does not depend on the caller settling first. A newer local write with a
  different value keeps its own hold through an older write's echo or
  rejection. The hold tracks values, not writes: when an older in-flight write
  carries the same value as the newest one (25, then 30, then 25), the older
  write's echo or settlement ends the newest write's hold. When an op settles
  as `unconfirmed`, `unacknowledged` or `undeliverable`, its hold ends without
  a read-back. (Added 2026-12-13.) When the host acknowledges the op and its
  workflow is the active one, settlement reads the registers it turned away
  back from the document onto the canvas. If no graph is loaded when that
  acknowledgement arrives, the read-back is skipped and the turned-away value
  stays only in the document, as it did before read-back existed. Accepted:
  a later write to that register or the draft reconciliation below brings
  document and canvas back to one value, and a deferred read-back would need
  per-workflow state that must never reach another workflow's graph. A conflicting frame consumed while the hold was active is not
  re-applied, but later frames are no longer held, so the canvas keeps the
  local value until a later frame writes that register or a turn's draft
  reconciles the document
  ([CRDT-AUTHORITY-0035](CRDT-AUTHORITY-0035-human-canvas-authority-and-draft-reconciliation.md)
  decision 3). That ADR withholds the draft while the follower marks the
  canvas stale (decision 6), and the server-side reconciliation depends on
  the backend change it assumes.
- **Never shadowed, replayed, or re-stamped.** Pending ops are not applied to a
  copy of the graph, are not re-applied to the canvas over a later frame or
  after a lineage reset, and keep the `op_id` and stamp they were minted with.
  A retry, including a same-page replay under
  [CRDT-REPLAY-0039](CRDT-REPLAY-0039-retain-exhausted-operations-for-same-page-replay.md),
  re-sends the same envelope (package INVARIANTS FC-7).

Structural ops are not held: frames apply in `merge` mode and touch only what
the document changed, and a refused structural op is reverted register by
register as described in the decision above.

**Package basis** (`@comfyorg/comfy-multi-player`, cited at
[v0.3.10](https://github.com/Comfy-Org/comfy-multi-player/tree/86aecb931b4ec1662bf29aef24fb90af645a1536)).
[INVARIANTS](https://github.com/Comfy-Org/comfy-multi-player/blob/86aecb931b4ec1662bf29aef24fb90af645a1536/docs/INVARIANTS.md)
FC-5 forbids a follower writing the shared document or merging an optimistic
overlay into it; the package's op-based CRDT v1 decision
(`0001-op-based-crdt-v1.md` in its
[ADR directory](https://github.com/Comfy-Org/comfy-multi-player/tree/86aecb931b4ec1662bf29aef24fb90af645a1536/docs/adr))
carries the same rule (invariant 9, foreclosure 5). The package permits, but
does not require, a presentation-only overlay for a client that renders from
its follower document (KA-9; the package's [schema doc](https://github.com/Comfy-Org/comfy-multi-player/blob/86aecb931b4ec1662bf29aef24fb90af645a1536/docs/multiplayer-schema.md) §2.4). This frontend
does not render from the follower document: the canvas is the live graph, which
already shows the edit, so an overlay would only add a second model to
reconcile, the failure the 2026-09-24 revision removed. The one preview the
package sanctions beyond that is a client that runs `applyOps` over its own
replica and converges with the host by projection-equality
([schema doc](https://github.com/Comfy-Org/comfy-multi-player/blob/86aecb931b4ec1662bf29aef24fb90af645a1536/docs/multiplayer-schema.md) §2.2). That is a package and topology change. If
a preview beyond the hold is needed, it starts as a package ticket for
client-side `applyOps` projection, and no frontend overlay work proceeds until
it lands.

**Rejected:**

- A pending-op shadow surface, a presentation-only replay queue, and shadows
  cleared on document effect. Each keeps a second copy of graph state per
  pending op and must be reconciled with the live graph.
- Predicting document state the host has not produced yet, such as the slot
  index a pending grow will occupy, and minting against the prediction. It is a
  hand-written projection of `applyOps`; the sanctioned form is the package's
  own applier running on the client. Defer the dependent intent until the echo
  or rejection instead.
- Re-minting or re-stamping a pending op when its lineage changes.

`agentCrdtProjection.localEdits.test.ts` asserts one canvas value at each step
of a widget edit, a conflicting host frame, and the edit's rejection.

## Amendment (2026-12-18): recovery readiness requires wire correlation

`doc_subscribe` and `doc_subscribed` identify a workflow but carry no request
nonce. Sequence and lineage fences describe document state, not which
subscribe produced an acknowledgement. After a local refresh expires, a late
acknowledgement for it can therefore be indistinguishable from the response to
the next refresh for the same document.

The frontend continues to apply and project valid acknowledgements normally,
but does not label one with a local refresh identity. Partial-edit recovery
remains pending and then becomes unavailable when its bounded timer expires;
it never becomes ready from an uncorrelated response. Refresh requests remain
serialized and advance on their own expiry so one missing response cannot
starve the queue. Retargeting, replacement, and disposal still discard queued
refreshes.

The protocol prerequisite for verified recovery is an opaque client nonce in
`doc_subscribe` that the host returns unchanged in `doc_subscribed`. The
frontend may attribute readiness only after that field is supported and
validated on the actual wire path. A local token attached to whichever
request is currently in flight is not correlation.

## Notes

This ADR mirrors two cross-repo workspace decisions (ADR-010 follower
direction, ADR-011 one-branch distribution strategy) into the repository they
govern. It relates to [CRDT-LAYOUT-0003](CRDT-LAYOUT-0003-crdt-layout-intent-and-local-measurement.md)
and [ECS-0008](ECS-0008-entity-component-system.md). Linear FE-1330 tracked
the store-migration dependency the original text had; that dependency no
longer exists.

[PM-1293](https://linear.app/comfyorg/issue/PM-1293) proposed a competing
redesign of widget ownership and node replacement between the agent applier
and litegraph, built on the store-first layer. FE-2504 resolves it by removing
the store-first layer that redesign would have reshaped; the widget-in-flight
gap it identified is closed by the `localWidgetWrites` hold described above.

Files under `src/workbench/extensions/agent/crdt/` that carry this decision:
`docFrameClient`, `followerDoc`, `schemaGuard`, `docChangeCollector`,
`liveGraphApplier`, `agentCrdtProjection`, `localWidgetWrites`, `docOpMinter`,
`opSender`, `opCoalescer`, `batchPlacement`, `layoutFollowerBridge`, and the
`useAgentCrdtFollower` orchestrator. `ecsFollowerAdapter`, `graphMutations`,
`agentNodeMaterializer`, `pendingOpLedger`, and `followerGate` were deleted.

### Glossary

- **Product gate:** the existing agent feature flag resolved into the panel store.
- **Follower lifetime:** resources between product enablement and disablement or unmount.
- **Diagnostics:** the optional debug panel, snapshot and logging controls.
- **CRDT:** conflict-free replicated data type; here, the host-produced Yjs document.
- **Distribution:** the build's cloud, desktop or localhost endpoint/configuration category,
  not a rollout decision.
- **Provenance:** the `GraphIntentSource` (`local` | `agent-remote` | `load`) and layout actor
  under which a graph-API call runs.
