# ADR-GRAPH-MODEL-0095: Entity Stores, Identity and Node Ids

Date: 2026-12-05

## Status

Accepted

## Context

LiteGraph nodes, links, reroutes and widget values keep their state in
dedicated stores keyed by root graph id (ADR-ECS-0008). Registration follows the
collision policy of ADR-ECS-IDENTITY-0016, and node id reminting follows
ADR-CRDT-MINT-0018. Litegraph mints node ids for graphs that may share their id
space with the in-app agent's collaborative document, and announces graph
mutations to that document. Nodes are addressed by local ids, colon-joined
execution ids and subgraph-UUID locator ids.

Several invariants about these stores and id forms are not visible from the
types. The decisions below were recovered from code comments in the comment
purge. Loading, serialisation and the remapping that runs during `configure`
are in ADR-GRAPH-SERIALIZATION-0096.

## Decision

### Store keying and lifecycle

#### Detach and teardown

Detaching a node that may return (undo of a deletion) keeps its widget values
and drops only ordering. A node whose graph goes away takes its values with
it. `detachAllNodesFromStores` covers removal of a subgraph definition;
`LGraph.clear` detaches through `teardownOwnedGraphs`, which calls
`detachNodeFromStores` with `discard-values` for each node of the graphs it
owns.

#### One live graph per root graph id

Two live graphs that claim the same root graph id are an identity collision.
The registries reject the second claimant and the caller that owns id
allocation remints, as ADR-ECS-IDENTITY-0016 requires. That is correct in the
app because only one graph per id is live. Code that loads the same workflow id
twice, including test harnesses, must call `graph.clear()` on the first
instance before configuring the second.

#### Link topology keying

Link topology is partitioned by root graph and owning graph; the root's link-id
map is the identity authority. At most one live link targets an input slot, so
the target index answers connectivity in one lookup. Floating links are not
target-indexed. Slot keys are `${owningGraphId}:${nodeId}:${slot}`, with
target and origin keys branded separately.

#### Graph prefixes

`stripGraphPrefix` strips only genuine UUID segments, because node ids can
contain colons for other reasons (remapped `insert_workflow` ids).

#### Widget values

`announceValue` announces the value of a locally created widget, because
registration alone does not reach the document. Widget order reconciliation
never drops a tracked id.

#### Reactive graph id (`LGraph._id`)

The graph id is a `shallowRef`, because `configure` reassigns it on every
workflow load and reactive consumers key on the root graph id.

### Node id minting

#### Mint mode (`nodeIdMintModeFor`, `idAllocation.ts`)

`idAllocation.ts` stays pure and context-free; `LGraph` decides the mode.
`'crdt-disjoint'` applies only to a mint that lands directly on a root graph
sharing its id space with the agent's document. Nodes owned by a subgraph are
outside the document's scope and keep plain sequential ids. A disjoint mint
never advances the sequential counter.

#### Reserved bits (`AGENT_RESERVED_BIT`, `CRDT_DISJOINT_FLOOR`)

The agent mints ids as `2**40 | random52bits` (comfy-cli `mint_id()`,
`comfy_cli/workflow_ops.py`), so bit 40 is always set there. The app's
disjoint mint forces bit 40 clear and bit 41 set, which separates the two
ranges by construction, not by probability. If comfy-cli changes its
reservation bit, the partition silently stops holding, so the constant and
comfy-cli change together.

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
Pulling keeps no second copy of the binding state. The only registrant is
`attachDocOpMinter`, so a graph mints from the shared-safe range exactly when
its edits go to the document.

#### Shared counters (`Subgraph.state`, `LGraph.configure`)

Subgraphs share the root graph's id state; assigning state on a subgraph is a
no-op. When configuring, the root keeps the maximum of the existing and the
loaded counters so ids never collide across root and subgraphs.

#### Unpacking (`unpackSubgraph`)

Unpacked nodes are added with an unassigned id so `LGraph.add` chooses the mint
mode. Preassigning a sequential id would bypass disjoint selection in a
doc-bound root and, through the observe path, advance `state.lastNodeId` to a
disjoint value, which a disjoint mint must never do.

### Graph intents (`graphIntents.ts`)

Mutations are announced as commands from the graph API funnel (`add`,
`remove`, `_addLink`, `_removeLink`, `clear`, widget value writes) with the
caller's provenance. The document minter listens here instead of inferring
intent from store deltas. Provenance is a synchronous innermost-wins scope:
`configure` is `load`, the CRDT applier is `agent-remote`, everything else is
`local`. A field write on a node its graph does not hold yet announces
nothing; the following `add_node` carries the field.

### Node, locator and execution ids

#### Locator ids are per definition, execution ids per instance

A `NodeLocatorId` (`<subgraph-uuid>:<local-id>`, or `<local-id>` at the root)
is the same for every instance of a node inside a subgraph; an execution id
changes with the instance path. Locator and execution ids key root-graph nodes
by their bare id. `subgraphIdFromState` maps a root-owned node, or one whose
root graph is not yet known, to `null`.

#### Colon-bearing root ids are kept whole

comfy-multi-player's `insert_workflow` remaps inserted node ids to derived
strings containing colons (`insert:<opId>:root:node:<id>`) that are not
subgraph scoping. A root-owned node has no ancestor path, so
`executionIdFromState` keeps its raw id whole through
`createLeafNodeExecutionId`. A node that belongs to a subgraph still goes
through the strict segment-splitting path.

#### Workflow ids and prompt ids differ in type

Runtime node ids are branded strings. `serializeNodeId` narrows integer-like
ids back to numbers for the workflow JSON, while the API prompt keys nodes by
string. The two halves disagree on type by design.

#### Detached nodes

LiteGraph clears `node.graph` before `onNodeRemoved` fires.
`getExecutionIdForNodeInGraph` takes the graph explicitly so ids can still be
resolved for a detached node.

### Links and reroutes

#### Stores are the source of truth (`registerLinkTopology`, `registerRerouteChain`)

`LLink._state` and `Reroute._chain` are the stores' reactive proxies once
registered, so field writes are tracked and the store and object always agree.
Every site that adds a link or reroute to a graph map must register it;
`LGraph._addReroute` is the only way to populate `reroutes`. A link that loses
a first-wins id collision stays detached (`_graphScope` unset), and
unregistering it is a no-op, so it cannot corrupt the winner. Slot link reads
go through the store; floating links are never included.

#### Reroutes

A reroute stores only ids and a `WeakRef` to its network and needs no
disposal. Its link membership (`linkIds`, `RerouteChain`) is derived from the
links' `parentId` chains, never stored. `floating` exists only on the last
reroute of a floating chain (nearest the input).

#### Floating links (`LLink.disconnect`, `LGraph.removeReroute`, `slotFloatingLinks`)

A floating link has exactly one endpoint, so its attachment is encoded in its
own origin and target fields and nothing is stored on the slot. Floating from
an output keeps one floating link per final reroute; floating from an input
lets the final reroute hold many. A floating link is a unique branch: it is
removed when it has no parent reroute or the parent has other links. A chain
cannot float from both sides; such a reroute is removed.

#### Reroutes outlive their links as real floating links

Removing a node does not remove a reroute on one of its links. The reroute
stays in the graph and its floating-link id resolves to a real registered
floating link in `graph.floatingLinks`, not a dangling id. Snapshots serialise
that floating link with the reroute, so the reroute survives reload validation
and undo/redo of the delete reproduces the same graph.

#### Drag operations (`LinkConnector`, `RenderLink` implementations)

`LinkConnector.state` is a plain object that is the source of truth for a drag
and may be replaced or proxied; it is dereferenced at the start of each
operation and never held across functions. `RenderLink` capability checks
return `false` instead of throwing. Floating-terminus checks run before a new
link is created, because creating it clears the floating marker. A floating
link is disconnected before re-targeting, or the target slot's cleanup would
remove it. Output drops on a reroute resolve once, before connecting, because
connecting re-anchors the chain and changes membership; results are filtered
before any connection is re-created.

## Consequences

- Stores reject or reconcile collisions predictably and keep serialisation and
  identity consistent with the document.
- Changing comfy-cli's id layout requires changing `AGENT_RESERVED_BIT` and
  `CRDT_DISJOINT_FLOOR` together with it.
- Code that adds nodes must go through `LGraph.add` with an unassigned id to
  get the correct mint mode.
- New mutation paths must raise intents, or the agent document misses them.
- Code that splits ids on `:` must first decide whether the node is root-owned.
  Id helpers must not assume `node.graph` is set during removal.
- New code that creates links or reroutes must call the register functions.
- Reroute chains are preserved across delete, undo and redo, at the cost of
  keeping orphan floating links until the user removes them.
