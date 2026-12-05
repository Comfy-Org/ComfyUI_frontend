# ADR-CRDT-WRITE-0088: Human Edit Minting, Addressing, and Sending

Date: 2026-12-05

## Status

Accepted

## Context

Local canvas edits are minted into semantic operations (`docOpMinter`,
attached by `attachDocOpMinter`), enveloped (`opEnvelope`) and sent
(`opSender`) to the bound workflow's shared document. The live graph and the
document disagree on slot order, widget storage and graph identity, and the
host judges batches in order against stamps.

These decisions were recovered from code comments in the comment purge. They
build on ADR-CRDT-WRITE-0035 (holding ops across a tab suspension),
ADR-CRDT-STAMPS-0051 (stamping above what was received),
ADR-CRDT-REPLAY-0039, ADR-CRDT-INPUTS-0030 (addressing inputs by name),
ADR-CRDT-MINT-0018 and ADR-WIDGET-SERIALIZATION-0047. The inbound side and the
relay and applier wire facts the sender relies on are in "Follower
Subscription, Wire Contract, and Projection onto the Live Graph"
(ADR-CRDT-FOLLOWER-0087).

## Decision

### Minting

- Only `local` intents mint; provenance comes from the intent, never inferred.
- The minter collects one tick's intents synchronously and enqueues them as one
  batch at end of tick. `add_node` is snapshotted then, because paste
  configures after adding. A node added and removed in one tick mints nothing.
- The bound root graph id comes from serialized state, not the live canvas, so
  it is correct during a tab switch.
- **The doc-bound check reads the live graph at mint time and never latches.**
  A workflow switch rebuilds the canvas against a new root graph without
  changing panel flags, and `LGraph.clear` rotates a graph's id in place
  without changing the bound workflow.
- A doc-bound root graph mints node ids from the range disjoint from the
  agent's (ADR-GRAPH-MODEL-0095), so concurrent local and agent node creation
  cannot collide.
- **The document binding outlives the turn.** `shouldMint` checks only the
  flag, the binding and teardown, so typing into an agent-created widget while
  the agent is idle still round-trips.

### What the minter sends

- A canvas rename mints `set_node_field`; title and `mode` are in the frozen op
  vocabulary.
- The minter strips `flags.ghost`. The private `__incarnation` key never leaks
  into a pasted `add_node`.
- Ephemeral widgets such as `$$node-text-preview` and `preview_text` are never
  minted. `PreviewAny` has no widget inputs, so `preview_text` could only be
  `unknown_widget` to the host.
- Uncatalogued classes keep positional `widgets_values`, which the applier
  stores opaquely. When a catalog is shorter than a dynamic combo's
  sub-widgets, the overflow is stored under `_extra_N`.
- When a class repeats a widget name, the minter addresses the register of the
  widget the follower kept and refuses the other.
- Link edits are addressed by input name against document order
  (ADR-CRDT-INPUTS-0030).

### Promoted host writes

- The subgraph definition decides where a promoted write goes, because the
  instance's `inputs` mirror can omit a declared promoted input.
- Promoted host writes wait for catch-up (deadline = the ack timeout budget)
  instead of being refused. In a pre-mint binding a write still held at the
  deadline stays on the canvas, because the turn-start mint seeds from it.
- A live index into a promoted array is accepted only if the document's count
  and promoted-name order agree; with no array yet, the definition order still
  applies. Refused writes are dropped before enqueue, so one rejection cannot
  abort the batch.

### Concurrent writes to one register

- A widget register is one last-writer-wins value. A widget write is in flight
  while the document still reads its pre-write value, and an in-flight
  selector write decides dynamic-combo grow. While it is in flight the
  follower holds the remote value for that register (ADR-CRDT-FOLLOWER-0087,
  Projection).
- `opSender` keeps one batch in flight and sends batches in order, and the host
  judges them in order, so once a later edit's verdict is in, every earlier
  mint has been judged.

### Envelope

- `GraphOperation` is derived from the package's op union. Only the transport
  layer adds `op_id`, `actor`, `base_version` and `stamp`.
- `op_id` is minted once and every resend reuses it; the host rejects reuse
  with a changed payload.
- Batches cap at 256 ops and 4 MiB. `clear` is always a batch of one. An
  oversized single op ships alone for the host to reject.
- Each op is serialized once at admission, and its wire payload and `op_id` are
  captured then, so a stateful `toJSON` cannot change what is sent.
  Serialization failures settle at admission. The only later change is the
  counter lift of an unsent batch under ADR-CRDT-STAMPS-0051.

### Sender

- Admission is synchronous and delivery is deferred to end of tick, so
  retargeting cannot change pinned identity while N-node edits still batch.
- One in-flight batch, FIFO. Re-entrant admissions queue behind the current one
  to keep `base_version` order.
- A batch is bound to its workflow id at enqueue and the bound workflow is
  re-read before every send. An unbound batch settles `unconfirmed` if it was
  transmitted, `undeliverable` otherwise. While the tab is inactive the sender
  parks instead (ADR-CRDT-WRITE-0035), so a queued delete reaches the same
  workflow on return.
- `abortIfUnbound` settles only when the workflow binding has changed, so
  callers with an earlier unbind signal (a refused resubscribe, a retarget)
  call it at once. A credential refusal also calls it at once, after the bridge
  has cleared its sent workflow and before `transport.reconnect()` opens the
  socket that re-binds the same id, so an in-flight batch settles as unbound.
  `bridge.resubscribe()`, by contrast, re-binds synchronously when its
  subscribe goes out.
- `abortAll` runs on `doc_reset`, because the draft that caused it already
  carries the ops.
- A Lamport cursor is kept per workflow and reset only by that document's
  reset, because the observed sequence reads 0 between subscribe and ack.

## Consequences

- Sender changes must keep `op_id`s stable across retries and mint order per
  document.
- Any new op that addresses slots or widgets must translate live positions to
  document positions before minting.
- Changes to the frozen op vocabulary or relay validation need a matching
  update here and in ADR-CRDT-FOLLOWER-0087.
