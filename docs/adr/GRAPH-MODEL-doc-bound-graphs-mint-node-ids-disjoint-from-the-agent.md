# ADR-GRAPH-MODEL-doc-bound-graphs-mint-node-ids-disjoint-from-the-agent: Doc-bound graphs mint node ids from a bit range disjoint from the agent's

Date: 2026-12-05

## Status

Accepted

## Decision

The frontend and the server-side agent add nodes to the same collaborative
document concurrently. Sequential minting from `state.lastNodeId` lets two
actors with the same baseline mint the same id before either sees the other's.
The agent (comfy-cli `mint_id()` in `comfy_cli/workflow_ops.py`) mints
`2**40 | random52bits`, so bit 40 is always set in its ids.

A root graph bound to the document mints in `'crdt-disjoint'` mode
(`idAllocation.ts`, mode chosen by `LGraph` through `nodeIdMintModeFor`): bit 40
clear and bit 41 set (`AGENT_RESERVED_BIT`, `CRDT_DISJOINT_FLOOR`). The two
ranges cannot overlap by construction, not merely by low collision odds. Only a
mint that lands directly on a doc-bound root uses this mode; subgraph-owned
nodes and plain local graphs keep `'sequential'`, and a disjoint mint never
advances the sequential counter. This separates frontend ids from agent ids
only. Two frontend replicas both mint random ids in the same range and check
only their own reserved ids, so they can still collide with low odds;
ADR-CRDT-MINT-merge-identity-for-node-transfers's clause 4 (replacements from a globally collision-free
space) still needs the actor-scoped id refactor.

## Considered Options

- Keep `'sequential'` everywhere: concurrent local and agent adds collide.
- Random ids in the same range as the agent: collisions become unlikely, not
  impossible.
- Actor-scoped ids for every graph (ADR-CRDT-MINT-merge-identity-for-node-transfers future work): the
  durable fix, but a format change for all workflows.

## Consequences

The partition depends on a constant in another repository. If comfy-cli changes
its reserved bit, the partition silently stops holding, so `AGENT_RESERVED_BIT`
and comfy-cli change together; tests import the production constant but cannot
verify comfy-cli. Non-doc-bound graphs keep the known sequential collision gap
between independent actors, which is outside the supported model.
