# ADR-CRDT-WRITE-0035: Hold Pending Human Ops Across a Tab Suspension

Date: 2026-09-19

## Status

Proposed

Amended 2026-09-24 by
[FE-2504](https://linear.app/comfyorg/issue/FE-2504/agentcrdt-remove-store-first-remote-apply-and-every-reconciliation):
the sender-side hold (suspend, resume, `pendingOps`) is unchanged. The
"rebind reconcile" this ADR guarded no longer exists: on tab return the
follower applies only the document changes collected while the tab was
inactive (`AgentCrdtProjection.applyCollected`), so a live node with a pending
human `delete_node` is never re-created and no `LocalIntent` skip set is
needed. `pendingOpLedger` and `PendingLocalEdits` were deleted. References to
the reconcile, to `pendingOpLedger`, and to `LocalIntent` below are
historical.

Amended 2026-11-18 by BE-26287 (one chat per workflow tab): when the panel
unbinds from a workflow while its tab is inactive and the sender still holds
unsettled batches (in flight, queued or unsealed) for that workflow, the
follower treats that unbind like a pause: it holds them, keeps the projection
bound and resumes when the panel binds the workflow again.
`unsyncedHumanOps` separates live pending batches (`recordPendingHumanOps`)
from blocking unsynced intent (`recordUnsyncedHumanOps` for unbound edits or
terminally lost batches, plus `unsyncedAtLoad` across reloads or disposed
recorders), while persisting their union so reload still guards. The panel's
restore guard (`hasUnsyncedHumanOps`) is skipped only when
`canResumeHeldWorkflow(workflowId)` holds—that is, the follower holds that
workflow and `hasBlockingUnsyncedHumanOps` reports no non-replayable intent for
it—so an unbound edit made before the restore completes still keeps the
workflow unbound. "A real detach still aborts at once" in the Decision below
now applies only when the sender holds nothing for the workflow being left. A
move to another workflow's chat still aborts: `opSender` is one serial queue,
so a parked batch for one workflow would block another's, and an edit still
unconfirmed on a direct switch between two tabs with chats settles
`unconfirmed`. Closing that gap needs per-workflow queues in `opSender` or the
bounded drain under Alternatives considered.

Amended 2026-12-02 by PM-2451: the follower now keeps one sender per workflow,
so a held workflow no longer blocks another and a move to another workflow's
chat holds rather than aborts. Once another workflow is bound, a held
workflow that is not revisited within five minutes settles its batches as a
retarget would, so the edits are reported as unsynced instead of staying
parked until teardown. When a workflow is held before any lineage is known,
the acknowledgment on return settles only the ops that were pending when the
hold began and rebuilds the canvas from the document on the next frame; edits
made after returning are sent to the acknowledged lineage. A `doc_reset` that
lands while a workflow is held replaces the held lineage, so the return
subscribes with the new lineage.

## Context

The human write leg (`opSender`) mints each batch against the workflow the
follower is subscribed to and re-reads that subscription before every send. A
batch whose workflow is no longer the subscribed one settles `unconfirmed` if
already transmitted, or `undeliverable` otherwise. It is never re-addressed,
which is what keeps one workflow's ops out of
another workflow's document
([CRDT-FOLLOWER-0025](CRDT-FOLLOWER-0025-in-app-agent-crdt-follower-and-distribution-resolved-boundaries.md),
`crossWorkflowPending.test.ts`).

Switching editor tabs does not rebind the agent session; it only pauses the
subscription. The follower treated that pause like a lost subscription: it
aborted the in-flight batch and the queued batches behind it. A `delete_node`
queued behind an in-flight edit when the tab switched was dropped without ever
reaching the host, and nothing surfaced the drop. On return, the follower
rebinds its adapter session and the first frame runs a full document-to-store
reconcile. The document still held the node, so the reconcile re-added its
record and the store-first follower recreated the node the user had deleted.

Two forces constrain the fix. The never-retarget rule must survive: a batch
may be delayed, never re-addressed. The reconcile must keep treating the
document as authoritative for everything except the human's own edits that the
host has not yet confirmed; removing the rebind reconcile would mask the
dropped write and change the follower's state seam.

## Decision

Distinguish a paused subscription from a lost one, and hold rather than drop.

- `opSender` gains idempotent `suspend()` and `resume()`. While suspended,
  `transmit()` parks a batch instead of sending or settling it; a batch that
  was already sent keeps its result timer, so a late result still settles it.
  `resume()` re-transmits only a parked batch; the transmit-time subscription
  check is unchanged, so a batch whose workflow is no longer subscribed still
  settles `unconfirmed` if transmitted or `undeliverable` otherwise.
  `abortIfUnbound()` keeps its meaning as the hard
  abort for a refused subscription or a real retarget.
- `useAgentCrdtFollower` suspends the sender only when the tab of the workflow
  it is bound to goes inactive, and remembers that workflow. A rebind to
  another workflow, or a real detach, still aborts at once. On the active edge
  the follower skips the abort for the remembered workflow and resumes once
  the subscribe has actually left the transport, either synchronously or from
  the later `doc_subscribed` acknowledgement; a refusal still aborts.
- `opSender` exposes `pendingOps()` for the sender's own bookkeeping. The
  projection no longer consults it (historical: it fed a `LocalIntent` skip
  set for a whole-document catch-up that no longer runs).

Alternatives considered:

- Drain before unsubscribing. Keeps the subscription alive until the sender
  empties. Closes the same hole for the common case but needs a cancellable
  deferral inside the watcher and a bounded wait; it can be layered on later.
- A retry queue that resends `undeliverable` ops when the workflow rebinds.
  Duplicates the sender's ordering and never-re-mint rules outside the module
  that owns them.
- Not arming the reconcile on a same-lineage rebind. Hides the symptom while
  the host document stays wrong and removes the safety net that realigns the
  stores after a tab's serialized state rehydrates them.
- Wiring `pendingOpLedger` as the intent source now. That wiring is in flight
  elsewhere; the port lets it replace the sender-derived set without touching
  the adapter.

## Consequences

### Positive

- A human delete made moments before a tab switch reaches the host once the
  tab returns; the canvas and the document converge instead of diverging.
- The rebind reconcile no longer resurrects a node the user deleted while the
  delete is still in flight. This half is load-bearing: a host that withholds
  the result for an unsubscribed tab leaves the pre-switch batch to the
  result-silence resend, so the held delete can trail the return by tens of
  seconds.
- The never-retarget invariant and its tests are untouched.

### Negative

- Parked ops live in memory until the tab returns, the session retargets, or
  the follower is torn down; they die with the page or when the panel
  unmounts.
- The eager abort on a null subscription is kept for the refusal path, so a
  refused resubscribe on return still drops the held batch.
- A batch already carried by the wire retains its creator-owned Lamport
  counter on retry. A node another actor touched at a higher counter can win
  against that delete, which is dropped as `lww-dropped`. A batch parked
  before its first send is instead lifted above the received document counter
  after catch-up, as specified in
  [CRDT-STAMPS-0051](CRDT-STAMPS-0051-human-ops-stamp-above-what-they-have-received.md).
- The incremental frame path still upserts a pending-deleted node when another
  actor edits it before the delete lands; only the catch-up consults local
  intent.
- Terminal `unacknowledged` or `unconfirmed` deletes leave local intent. A later
  catch-up converges to the host document and can restore a node whose delete
  never applied. Lost-write feedback remains follow-up work; unknown outcomes
  are not hidden indefinitely.

## Notes

The backend can also re-project a document over a human draft at turn start;
that is a separate, per-turn cause of the same symptom, tracked internally.

### `base_version` is the creator-owned Lamport counter

As of 2026-10-12, [FE-3399](https://linear.app/comfyorg/issue/FE-3399)
uses the package's `observedDocCounter` and `tickLamport` for human ops.
The envelope puts the same creator-owned Lamport counter in `base_version` and
`stamp[0]`. Before the first document update, the observed counter is zero.
After an update, the package reads both winning stamps and clock reservations.

The package's accepted [Lamport ordering decision](https://github.com/Comfy-Org/comfy-multi-player/blob/86aecb931b4ec1662bf29aef24fb90af645a1536/docs/adr/0005-lamport-ordering-v1-migration.md#L5-L16)
defines the winner key as `[counter, actor, op_id]`.
[`freezeLamportEnvelope`](https://github.com/Comfy-Org/comfy-multi-player/blob/86aecb931b4ec1662bf29aef24fb90af645a1536/src/clock.ts#L147-L162)
writes one counter into both fields.
[`stampKey`](https://github.com/Comfy-Org/comfy-multi-player/blob/86aecb931b4ec1662bf29aef24fb90af645a1536/src/stamps.ts#L44-L70)
uses a present valid stamp as the ordering authority, with `base_version` and
`actor` as the fallback. The document-version wording in the README and
`OpBase` declaration is stale and superseded by that accepted decision.

Cloud [pins package 0.3.10](https://github.com/Comfy-Org/cloud/blob/9695d6d85581de548c22755205722ef13e59e319/services/agent/dochost/package.json#L14-L17)
and [passes inbound ops to `applyOps` unchanged](https://github.com/Comfy-Org/cloud/blob/9695d6d85581de548c22755205722ef13e59e319/services/agent/dochost/src/server.ts#L606-L649).
Go checks [`op_id` for dedupe and actor fields for authorization](https://github.com/Comfy-Org/cloud/blob/9695d6d85581de548c22755205722ef13e59e319/common/websocket/messages/crdt.go#L563-L649).
The separate [`workflow_docs.seq` compare-and-swap](https://github.com/Comfy-Org/cloud/blob/9695d6d85581de548c22755205722ef13e59e319/services/agent/internal/docstore/docstore.go#L194-L224)
guards persistence, not semantic ordering.
Cloud's [authority ADR](https://github.com/Comfy-Org/cloud/blob/9695d6d85581de548c22755205722ef13e59e319/services/agent/docs/adr/0001-crdt-authority-and-replication-boundary.md#L68-L79)
forbids a Go applier and server sequence as the conflict-ordering authority.
These package and host contracts establish the counter definition; no further
host confirmation is required.
