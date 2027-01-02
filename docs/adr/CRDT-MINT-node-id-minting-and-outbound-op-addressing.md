# ADR-CRDT-MINT-node-id-minting-and-outbound-op-addressing: Node Id Minting Modes and Outbound Op Addressing

Date: 2026-12-05

## Status

Accepted

## Context

The frontend and the server-side agent can add nodes to the same shared document concurrently, and `attachDocOpMinter` turns live canvas edits into document ops. The live graph and the document disagree on slot order, widget storage and graph identity. These rules lived in code comments in the id-allocation, minter, link-position, widget-form and panel tests. These records were moved out of code comments when the repository adopted a no-comments policy. They extend ADR-CRDT-MINT-merge-identity-for-node-transfers and ADR-WIDGET-SERIALIZATION-agent-wire-widget-form-is-proven-not-derived.

## Decision

### Node id minting modes

#### `'sequential'` mode keeps a known collision gap

The default `'sequential'` mode mints from local state (`mintSequentialId`): the next id after `state.lastNodeId`, skipping reserved ids and wrapping to an unused safe integer at the boundary, so a plain increment would reuse a reserved id. `observeNodeId` only raises the counter to ids it has already seen, so two actors with the same baseline that each mint before seeing the other's mint produce the same id. This gap is accepted: plain local graphs keep `'sequential'` unchanged, and the fix is scoped to doc-bound graphs.

#### `'crdt-disjoint'` mode for doc-bound graphs

A graph bound to the agent's collaborative document mints in `'crdt-disjoint'` mode. Its ids have bit 40 clear and bit 41 set. The agent (comfy-cli `mint_id()`) mints `2**40 | random52`, so bit 40 is always set. The two ranges are disjoint by construction, not by low collision odds. Tests import the production `AGENT_RESERVED_BIT` instead of repeating the literal, but they cannot verify comfy-cli's actual minting.

#### Minting is delegated to `graph.add`

`unpackSubgraph` leaves the interior node's id unassigned and lets `graph.add` mint it, so doc-bound roots get a disjoint-range id. `'crdt-disjoint'` mode never touches the sequential counter.

### Outbound op minting addresses the document

**Connect ops are resolved by name against document order.** The applier treats `to_slot` as an index into the destination node's document-order `inputs`, and the wire connect op has no name field. Live order drifts: a regrown autogrow slot moves to the end of its group. The minter resolves the live slot's name to its document index before sending.

**Promoted writes are placed by the definition.** The instance's `inputs` mirror can omit a declared promoted input, so the subgraph definition decides where a write goes.

**The doc-bound check reads the live graph at mint time.** A workflow switch rebuilds the canvas against a new root graph without changing panel flags. `LGraph.clear` also rotates a graph's id in place without changing the bound workflow. Both mean the check must not latch.

**Named widget forms.** Key order in `widgets_values_named` has no meaning, because objects reorder integer-like keys. That is why the named form exists. Only enumerable own keys travel as JSON, so an order entry for a key that would not be sent is refused.

## Consequences

- Concurrent local and agent node creation cannot collide on doc-bound graphs.
- Local, non-doc-bound graphs can still collide if two independent actors share a baseline; that is outside the supported model.
- Any change to the agent's reserved bit must change `AGENT_RESERVED_BIT` and comfy-cli together.
- Any new op that addresses slots or widgets must translate live positions to document positions before minting.
