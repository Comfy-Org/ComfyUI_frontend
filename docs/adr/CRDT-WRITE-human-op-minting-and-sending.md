# ADR-CRDT-WRITE-human-op-minting-and-sending: Human Operation Minting and Sending

Date: 2026-12-05

## Status

Accepted

## Context

Local edits are minted into semantic operations (`docOpMinter`), enveloped (`opEnvelope`), and sent (`opSender`). The ordering, identity, and widget-form rules were in code comments. These records were moved out of code comments when the repository adopted a no-comments policy. It builds on ADR-CRDT-WRITE-hold-pending-human-ops-across-tab-suspension, ADR-CRDT-STAMPS-human-ops-stamp-above-what-they-have-received, and ADR-WIDGET-SERIALIZATION-agent-wire-widget-form-is-proven-not-derived.

## Decision

### Minting

- Only `local` intents mint; provenance comes from the intent, never inferred. Intents are collected synchronously and enqueued at end of tick; `add_node` is snapshotted then because paste configures after adding. A node added and removed in one tick mints nothing.
- The bound root graph id comes from serialized state, not the live canvas, so it is correct during a tab switch.
- A doc-bound root graph mints node ids from the disjoint agent range.
- Promoted host writes wait for catch-up (deadline = ack timeout budget) instead of being refused. In a pre-mint binding a write still held at the deadline stays on the canvas, because the turn-start mint seeds from it.
- A live index into a promoted array is accepted only if the document's count and promoted-name order agree; with no array yet, the definition order still applies. Refused writes are dropped before enqueue so one rejection cannot abort the batch.
- A widget write is in flight while the document still reads its pre-write value; an in-flight selector write decides dynamic-combo grow.

### Envelope and sender

- `GraphOperation` is derived from the package's op union. Only the transport layer adds `op_id`, `actor`, `base_version`, `stamp`.
- `op_id` is minted once; resends reuse it (changed-payload reuse is rejected host-side). Batches cap at 256 ops and 4 MiB; `clear` is always a batch of one; oversized single ops ship alone for the host to reject.
- Each op is serialized once at admission; the wire form and envelope are captured then, so a stateful `toJSON` cannot change what is sent. Serialization failures settle at admission.
- Admission is synchronous and delivery deferred to end of tick, so retargeting cannot change pinned identity while N-node edits still batch.
- One in-flight batch, FIFO. Re-entrant admissions are queued behind the current one to keep base_version order.
- The bound workflow is re-read before every send; an unbound batch settles `unconfirmed` (if transmitted) or `undeliverable`. While the tab is inactive the sender parks instead. `abortIfUnbound` settles only when the workflow binding has changed, so callers with an earlier unbind signal (a refused resubscribe, a retarget) call it at once; a credential refusal also calls it at once, after the bridge has cleared its sent workflow and before `transport.reconnect()` opens the socket that re-binds the same id, so an in-flight batch settles as unbound; `bridge.resubscribe()`, by contrast, re-binds synchronously when its subscribe goes out. `abortAll` on `doc_reset` because the draft that caused it already carries the ops.
- A Lamport cursor per workflow, reset only by that doc's reset, because the observed sequence reads 0 between subscribe and ack.

### Widget form

- `widgets_values_form` is declared only when proven from the post-hook payload, because extension serialize hooks rewrite values after core writes them. A wrong form is worse than none.
- Probe order is most-specific cause first. Invariant failures go to `assert`; violations are suppressed, not thrown, since third-party packs can break them. Undeclared-form reports are once per class and reason; nodes with no value widgets are not reported. Destructuring defaults let stored widget state fill fields the live widget omits.

## Consequences

Sender changes must keep op ids stable across retries and mint order per document.
