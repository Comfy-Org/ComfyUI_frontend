# ADR-ECS-IDENTITY-node-id-minting-graph-intents-and-graph-scoped-stores: Node Id Minting, Graph Intents, and Graph-Scoped Stores

Date: 2026-12-05

## Status

Accepted

## Context

Litegraph mints node ids for graphs that may share their id space with the in-app agent's collaborative document, and announces graph mutations to that document. The dedicated entity stores (node data, links, reroutes, groups, widget values) are keyed by root graph id. These rules lived in code comments in `LGraph.ts`, `idAllocation.ts`, `docBoundGraphs.ts`, `remintLinkRemap.ts`, `unpackSubgraph.ts`, `graphIntents.ts` and the litegraph tests. These records were moved out of code comments when the repository adopted a no-comments policy. ADR-CRDT-MINT-merge-identity-for-node-transfers, ADR-ECS-entity-component-system, ADR-ECS-IDENTITY-entity-id-collision-policy-and-recovery and ADR-CRDT-LAYOUT-crdt-layout-intent-and-local-measurement remain the parent decisions.

## Decision

### Node id minting and graph intents

#### Mint mode (`nodeIdMintModeFor`, `idAllocation.ts`)

`idAllocation.ts` stays pure and context-free; `LGraph` decides the mode.
`'crdt-disjoint'` applies only to a mint that lands directly on a root graph
sharing its id space with the agent's document. Nodes owned by a subgraph are
outside the document's scope and keep plain sequential ids.

#### Reserved bits (`AGENT_RESERVED_BIT`, `CRDT_DISJOINT_FLOOR`)

The agent mints ids as `2**40 | random52bits` (comfy-cli `mint_id()`,
`comfy_cli/workflow_ops.py`), so bit 40 is always set there. The app's
disjoint mint forces bit 40 clear and bit 41 set, which separates the two
ranges by construction, not by probability. If comfy-cli changes its
reservation bit, the partition silently stops holding.
`matchesReservedBitConvention` is deliberately weak: it only guarantees that an
id failing it has both reserved bits clear. It cannot tell the two mints
apart. Nonnumeric legacy ids (`"named"`, `"57:3"`) predate both conventions
and return `false` instead of throwing; `isReservedBitRangeNodeId` tells
callers whether the convention applies at all.

#### Exact integer parsing (`isExactIntegerLiteral`, `safeIntegerValueOf`)

Integer checks run on the id's source digits, not on `Number(id)`, because
`Number('4398046511104.0001')` rounds to an integer. Callers convert the
validated safe integer to `BigInt`, never `BigInt(id)`: `BigInt` rejects
exponent-form strings such as `'2e12'` that `Number` accepts.

#### Doc-bound probe (`docBoundGraphs.ts`)

Litegraph must not import the app layer to learn which root graph is bound to
the document. The app registers a probe and litegraph pulls it at mint time.
Pull keeps no second copy of the binding state. The only registrant is
`attachDocOpMinter`, so a graph mints from the shared-safe range exactly when
its edits go to the document.

#### Shared counters (`Subgraph.state`, `LGraph.configure`)

Subgraphs share the root graph's id state; assigning state on a subgraph is a
no-op. When configuring, the root keeps the maximum of the existing and the
loaded counters so ids never collide across root and subgraphs.

#### Remints during configure (`remintLinkRemap.ts`, `LGraph.configure`)

When `add` remints a node id on collision, the payload's links still name the
requested id. Configure records requested → final ids, skips ids claimed by
more than one payload node, and repoints only payload links (never incumbent
links) before nodes configure their slots.

#### Unpacking (`unpackSubgraph`)

Unpacked nodes are added with an unassigned id so `LGraph.add` chooses the mint
mode. Preassigning a sequential id would bypass disjoint selection in a
doc-bound root and, through the observe path, advance `state.lastNodeId` to a
disjoint value, which a disjoint mint must never do.

#### Graph intents (`graphIntents.ts`)

Mutations are announced as commands from the graph API funnel (`add`,
`remove`, `_addLink`, `_removeLink`, `clear`, widget value writes) with the
caller's provenance. The document minter listens here instead of inferring
intent from store deltas. Provenance is a synchronous innermost-wins scope:
`configure` is `load`, the CRDT applier is `agent-remote`, everything else is
`local`. A field write on a node its graph does not hold yet announces
nothing; the following `add_node` carries the field.

#### Reactive graph id (`LGraph._id`)

The id is a `shallowRef` because `configure` reassigns it on every workflow
load and reactive consumers key on the root graph id.

### Graph-scoped stores, remint remapping and floating reroutes

#### One live graph per root graph id

Two live graphs that claim the same root graph id are an identity collision. The stores resolve it by reminting, which is correct in the app because only one graph per id is live. Code that loads the same workflow id twice, including test harnesses, must call `graph.clear()` on the first instance before configuring the second.

#### `LGraph.configure` and store scope

`configure` adopts the payload's graph id (`_configureBase`), while `clear` only drops store entries keyed by the id the graph held before configure. Anything the stores still hold for the incoming id survives the reload and is re-adopted instead of being read from the payload. `configure` must clear graph-scoped stores for the incoming id.

#### Colliding ids across nested definitions

When several subgraph definitions and the root claim the same node, link, reroute or group ids, the stores refuse to merge them. The later registration remints a fresh id and every reference is patched, so each scope still owns exactly one of each entity. The root graph keeps the ids it declared; definitions move. A host node's legacy `proxyWidgets` follow its own definition's remap.

#### Remint then remap link endpoints

When `configure` adds a payload node whose id collides with a live registration, `attachNodeToStores` remints the node. Links from the same payload named the node by its serialized id, so their endpoints follow the remint; otherwise they attach to the incumbent (link theft) or dangle. The remap applies only to unambiguous remints. When more than one payload node requests the same id, links stay on the first claimant rather than being guessed onto a remint. When a duplicate link id is rejected at registration, slot realignment follows the rejected alias through to the registered link.

#### Reroutes outlive their links as real floating links

Removing a node does not remove a reroute on one of its links. The reroute stays in the graph and its floating-link id resolves to a real registered floating link in `graph.floatingLinks`, not a dangling id. Snapshots serialise that floating link with the reroute, so the reroute survives reload validation and undo/redo of the delete reproduces the same graph.

## Consequences

- Changing comfy-cli's id layout requires changing these constants together.
- Code that adds nodes must go through `LGraph.add` with an unassigned id to
  get the correct mint mode.
- New mutation paths must raise intents, or the agent document misses them.
- Graph reloads and undo restores are deterministic with respect to store state, provided the previous owner of the root id is cleared.
- Merge and paste paths never silently attach links to the wrong node.
- Reroute chains are preserved across delete, undo and redo, at the cost of keeping orphan floating links until the user removes them.
