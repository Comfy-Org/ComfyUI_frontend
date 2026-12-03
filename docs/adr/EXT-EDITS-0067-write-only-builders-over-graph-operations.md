# ADR-EXT-EDITS-0067: Write-only builders over graph operations

Date: 2026-12-03

## Status

Proposed

## Context

Extension authors need concise edits without acquiring live node handles.
Hand-written operation arrays expose the command representation even for a
title change. A fluent API can hide that syntax, but it must not imply that
each setter immediately changes the document or that layout is measurable
between setters.

## Decision

Provide a callback-scoped, write-only builder that produces graph operations.
Document edits submit those operations through the existing dispatch system.
An offline build returns an outcome containing operations that can be inspected
and dispatched later. Neither form keeps live graph references.

Keep graph validation and application in the dispatch system. Keep history in
Change Tracker, semantic replication in the graph-intent minter, and geometry
in the layout command path. This follows the data/behavior separation in
[ADR-ECS-0008](ECS-0008-entity-component-system.md) without introducing another
entity registry or a second CRDT writer.

The builder closes when its synchronous callback returns. Escaped drafts cannot
append later. Callback exceptions, asynchronous callbacks, and invalid builder
inputs refuse the edit and report through the pack's failure boundary. Mutable
input values are copied when recorded. Only adjacent field writes to the same
node coalesce, so other operations retain their relative order.

One dispatch uses one undo scope. This is not a rollback transaction: host
callbacks may still fail during application, and existing graph-intent
listeners remain synchronous. Local completion is not remote acknowledgement.
The semantic follower and layout store own separate documents, so the builder
does not promise an atomic transaction across them.

### Creation returns an outcome before dependent edits run

`addNode` records a creation operation and returns a write-only draft with a
temporary ID. Later operations in the same batch can address that ID. Dispatch
checks references in order and rejects duplicate temporary IDs, references
before creation, and edits after removal before applying the batch.

The host must return either the created node's live ID or a creation failure.
Dispatch stops at a failed creation and returns `node_creation_failed`, the
failed operation's index, and the IDs from earlier successful creations.
Earlier changes remain in the undo scope. A constructor or insertion callback
can also mutate the host before failing, so the failure result is not proof
that the document is unchanged. Callers must inspect the document before
retrying a failed batch.

Pending IDs are portable strings in the operation data, distinct from live
`NodeId` values. The result's `createdNodes` mapping converts them to live IDs
for subsequent reads and edits. Live IDs name one node lifetime in one graph;
callers must reacquire them after removal, restoration, or reload.

### Custom-node stories establish the useful boundary

The following examples are illustrative ports of parts of existing rgthree
features, not claims that the pack has migrated.

#### Toggle a group without keeping mutable node handles

A workflow author uses rgthree's Fast Groups Muter to disable a group of nodes.
Fast Groups Bypasser uses bypass mode instead. The existing implementation
recomputes membership, reads activity, applies controller restrictions, and
changes the modes of the affected nodes, including subgraph descendants.

The pack decides which nodes to change from snapshots before recording edits.
The mutation portion can share one undo scope:

```typescript
function setModes(
  doc: DocumentReader,
  changes: readonly { nodeId: NodeId; mode: NodeMode }[]
) {
  return doc.edit((tx) => {
    for (const { nodeId, mode } of changes) tx.node(nodeId).mode(mode)
  })
}
```

The builder does not discover group membership or update the controller's
widget state. Shared-document restrictions still apply to subgraph-interior
edits. A full port needs those read and UI contracts as well as mode writes.

#### Replace a Context node while preserving its connections

A workflow author selects rgthree's **Convert To Context Big** action. The
existing helper creates a replacement, copies properties and position, waits,
reconnects links, removes the original, and computes the replacement's size.

Pending references express the creation and reconnection portion without a
live replacement handle. This example assumes that `replacementType` has an
API-visible definition with compatible declared slots:

```typescript
function replaceContext(
  doc: DocumentReader,
  original: NodeRecord,
  replacementType: string
) {
  const incoming = doc.getLinks({ targetNodeId: original.id })
  const outgoing = doc.getLinks({ sourceNodeId: original.id })
  return doc.edit((tx) => {
    const replacement = tx.addNode(replacementType, {
      graphId: original.graphId,
      title: original.title,
      position: original.position
    })
    for (const link of incoming) {
      tx.connect(link.source, {
        nodeId: replacement.id,
        slot: link.target.slot
      })
    }
    for (const link of outgoing) {
      tx.connect(
        { nodeId: replacement.id, slot: link.source.slot },
        link.target
      )
    }
    tx.node(original.id).remove()
  })
}
```

Creation failure stops before removing the original. This example omits
arbitrary legacy properties and live size measurement because the preview
does not expose those operations. Pending-slot validation uses the node
definition, so configuration-dependent dynamic slots need a separate contract.
The example does not establish that all legacy connection callbacks accept
the replacement or that host application rolls back on failure.

## Alternatives and consequences

Live node handles would make read-after-write and stable object identity appear
to be part of the contract. Write-only drafts avoid those obligations while
retaining fluent syntax. Raw operation arrays remain available.

A new general-purpose System class would duplicate the existing dispatch
owner without removing a responsibility. A second CRDT submission path would
risk emitting the same edit twice. Both are unnecessary for this API.

Keep one submission method, `dispatch`, and one scoped convenience, `edit`.
Offline `createEdit` returns operations for `dispatch`; a separate `commit`
alias would add another name for the same behavior. Slot addresses reuse
`SlotRef` instead of adding input, output, name, and index helper variants.
Group conveniences remain deferred until a port needs them.

The builder owns a mutable operation buffer during its callback. It is not
literally stateless. Its isolation comes from having no live graph references
or entity cache. Callers read snapshots separately and receive explicit
submission outcomes.

## Cost impact

The builder allocates temporary drafts and copies operation payloads. Escaped
drafts can retain that buffer even though they cannot append after the callback
ends. This design does not claim zero allocations or a measured speedup.

The host keeps its existing validation, undo snapshots, and CRDT submission
costs. Adjacent field coalescing can reduce local operation entries, but it
does not guarantee fewer network frames or lower server cost. Creation failure
and pending-reference validation add maintenance work to the dispatch contract.
They are needed by raw operation callers as well as fluent callers.

## Sources

- [Fast Groups Muter and its toggle logic](https://github.com/rgthree/rgthree-comfy/blob/bc48c6aaeca87bedbc14245d89f9bc6be37a630e/src_web/comfyui/fast_groups_muter.ts)
- [Fast Groups Bypasser's mode choices](https://github.com/rgthree/rgthree-comfy/blob/bc48c6aaeca87bedbc14245d89f9bc6be37a630e/src_web/comfyui/fast_groups_bypasser.ts)
- [Context conversion menu action](https://github.com/rgthree/rgthree-comfy/blob/bc48c6aaeca87bedbc14245d89f9bc6be37a630e/src_web/comfyui/context.ts)
- [Replacement helper and recursive mode edits](https://github.com/rgthree/rgthree-comfy/blob/bc48c6aaeca87bedbc14245d89f9bc6be37a630e/src_web/comfyui/utils.ts)
