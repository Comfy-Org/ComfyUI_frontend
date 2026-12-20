# ADR-CRDT-PROTOCOL-doc-relay-and-applier-wire-facts: Doc Relay and Applier Wire Facts

Date: 2026-12-05

## Status

Accepted

## Context

The frontend depends on how the Go doc relay serializes frames and how the pinned comfy-multi-player applier answers ops. These facts were comments in the conformance, frame-client, subscription, merge-scenario, rejected-write, and envelope tests. They were moved here when the repository adopted a no-comments policy.

## Decision

**Subscribe ordering.** `handleDocSubscribe` joins the fanout, then acks with `seq=N`, then sends a catch-up at that same `N`. Live `N+1` can overtake the ack. The catch-up at the ack's seq must still land. It is the only frame with what the state vector lacked. The catch-up window is one frame. An ack never rewinds an applied baseline. Without a following `doc_update`, the ack's seq becomes the outbound base version.

**`omitempty` fields.** A seq-0 `doc_subscribed` ack arrives with no `seq`. Rejections carry neither `applied` nor `skipped`, a fully applied batch has no `skipped`, and a full redelivery has no `applied`. Awareness frames omit an empty `state`, and `null` also counts as absent. Missing must read as empty, never as malformed.

**Gaps.** An ordinary sequence gap is replayed against the same lineage's state vector. Only a separately delivered `doc_reset` may replace the document.

**Applier outcomes.** Every submitted op gets an outcome. The unprocessed tail of a failed batch is `rejected/batch_aborted`, which the sender's reconcile keys on, and the merge lab shows it as "never got a turn", not "refused". Reconcile resends the batch minus the failed op with the same op_ids. A write to a missing node is `no-op` (delete-wins), never an error. Equal stamps are tie-broken by actor id on every replica. A clear is minted against a later observed seq so it does not lose to a same-base add. `reset_doc` stays outside `GraphOperation`. A `@ts-expect-error` enforces this at compile time.

**Rejections.** Widget-write rejections match on `code`, never `message`. `op_id` is optional on a failure, and the failing op is then resolved by index. When both are present, the minted op_id wins as defense at the trust boundary. Frontend-only classes (Note, custom Get/Set, blueprint hosts with promoted widgets) are absent from the pinned catalog, so the host rejects their `add_node`.

**Repeated widget names.** Schema v5 stores one register per occurrence of a name in a class's widget order. v4 stored one per name. The `dup#N` occurrence mapping is pinned so a pin change that remaps occurrences fails loudly.

## Consequences

Relay or applier changes to any of these facts are breaking changes to the frontend follower and sender. Conformance tests run against the pinned package so a pin bump surfaces them.
