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

## Alternatives and consequences

Live node handles would make read-after-write and stable object identity appear
to be part of the contract. Write-only drafts avoid those obligations while
retaining fluent syntax. Raw operation arrays remain available.

A new general-purpose System class would duplicate the existing dispatch
owner without removing a responsibility. A second CRDT submission path would
risk emitting the same edit twice. Both are unnecessary for this API.

The first fluent surface edits existing nodes. Creating and wiring pending
nodes needs explicit creation-failure and temporary-identity semantics before
the builder can present it as a safe convenience. Group conveniences and a
second commit alias are deferred rather than expanding the preview contract.
