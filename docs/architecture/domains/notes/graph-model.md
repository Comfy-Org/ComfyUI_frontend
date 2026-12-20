# Graph model notes

Constraints that code in the `graph-model` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Entity store lifecycle

- `detachNodeFromStores` on a node that may return (undo of a deletion) keeps its widget values and drops only ordering; a node whose graph goes away takes its values with it.
- `detachAllNodesFromStores` covers removal of a subgraph definition; `LGraph.clear` detaches through `teardownOwnedGraphs`, which calls `detachNodeFromStores` with `discard-values` for each node of the graphs it owns.
- Only one live graph may claim a root graph id; the registries reject a second claimant and the id-owning caller remints (ADR-ECS-IDENTITY-entity-id-collision-policy-and-recovery). Code that loads the same workflow id twice, including test harnesses, calls `graph.clear()` on the first instance before configuring the second.
- `LGraph._id` is a `shallowRef`, because `configure` reassigns it on every workflow load and reactive consumers key on the root graph id.

## Link and reroute stores

- `linkStore` partitions topology by root graph and owning graph; the root's link-id map is the identity authority.
- At most one live link targets an input slot, so the target index answers connectivity in one lookup; floating links are not target-indexed.
- Slot keys are `${owningGraphId}:${nodeId}:${slot}`, with target and origin keys branded separately.
- `LLink._state` and `Reroute._chain` are the stores' reactive proxies once registered, so field writes are tracked and store and object always agree.
- Every site that adds a link or reroute to a graph map calls `registerLinkTopology` or `registerRerouteChain`; `LGraph._addReroute` and `_removeReroute` are the only writers of `reroutes`, so the reroute store cannot silently desync.
- `unregisterAllLinkTopologies` and `unregisterAllRerouteChains` serve a graph whose links and reroutes leave the store without a whole-bucket wipe: removing a subgraph definition, or clearing a graph that shares its bucket.
- `graph.links` index access goes through `MapProxyHandler`, which resolves Map member names (`values`, `entries`, `constructor`) before keys, so a key equal to one of those names cannot be reached by index.
- A link that loses a first-wins id collision stays detached (`_graphScope` unset), and unregistering it is a no-op, so it cannot corrupt the winner.
- Slot link reads go through the store and never include floating links.
- A `Reroute` stores only ids and a `WeakRef` to its network and needs no disposal; its link membership (`linkIds`, `RerouteChain`) is derived from the links' `parentId` chains, never stored.
- `floating` exists only on the last reroute of a floating chain (nearest the input).
- A floating link has exactly one endpoint, encoded in its own origin and target fields; nothing is stored on the slot.
- Floating from an output keeps one floating link per final reroute; floating from an input lets the final reroute hold many.
- A floating link is a unique branch: it is removed when it has no parent reroute or the parent has other links. A chain cannot float from both sides; such a reroute is removed.
- Removing a node does not remove a reroute on one of its links: the reroute's floating-link id resolves to a real floating link registered in `graph.floatingLinks`, and snapshots serialise it with the reroute, so the reroute survives reload validation and undo/redo of the delete reproduces the same graph. Orphan floating links remain until the user removes them.

## Node id allocation

- `mintSequentialId` skips reserved ids and wraps to an unused safe integer at the boundary, so a plain increment of `state.lastNodeId` would reuse a reserved id.
- `observeNodeId` only raises the sequential counter to ids it has seen, which leaves the accepted same-baseline collision gap on non-doc-bound graphs (see ADR-GRAPH-MODEL-doc-bound-graphs-mint-node-ids-disjoint-from-the-agent).
- `idAllocation.ts` stays pure and context-free; `LGraph` decides the mint mode through `nodeIdMintModeFor` (see ADR-GRAPH-MODEL-doc-bound-graphs-mint-node-ids-disjoint-from-the-agent). `'crdt-disjoint'` applies only to a mint directly on a doc-bound root graph; nodes owned by a subgraph keep sequential ids.
- `'crdt-disjoint'` forces bit 40 clear and bit 41 set. It relies on comfy-cli's `mint_id()` returning `2**40 | random52` (comfy-cli commit aec5220); if comfy-cli stops setting bit 40, the partition breaks silently, and `matchesReservedBitConvention` would not flag an agent id with bit 40 clear and bit 41 set.
- `matchesReservedBitConvention` accepts any id with bit 41 set and only guarantees that an id failing it has both reserved bits clear; it cannot tell the app's and the agent's mints apart.
- Nonnumeric legacy ids (`"named"`, `"57:3"`) predate the reserved-bit conventions and return `false` instead of throwing; `isReservedBitRangeNodeId` tells callers whether the convention applies at all.
- `isExactIntegerLiteral` checks the id's source digits, not `Number(id)`, because `Number('4398046511104.0001')` rounds to an integer.
- Callers convert the validated safe integer from `safeIntegerValueOf` to `BigInt`, never `BigInt(id)`, because `BigInt` rejects exponent-form strings such as `'2e12'` that `Number` accepts.
- `lastGroupId` in serialisable graph state is a counter, not an id, so it is branded only where a group is constructed.
- Subgraphs share the root graph's id state; assigning `Subgraph.state` is a no-op. `LGraph.configure` keeps the maximum of the existing and loaded counters so ids never collide across root and subgraphs.
- `unpackSubgraph` adds nodes with an unassigned id so `LGraph.add` chooses the mint mode; a preassigned sequential id would bypass disjoint selection in a doc-bound root and, through the observe path, advance `state.lastNodeId` to a disjoint value.

## Node id forms

- A `NodeLocatorId` (`<subgraph-uuid>:<local-id>`, or `<local-id>` at the root) is the same for every instance of a node inside a subgraph; an execution id changes with the instance path.
- Locator and execution ids key root-graph nodes by their bare id; `subgraphIdFromState` maps a root-owned node, or one whose root graph is not yet known, to `null`.
- comfy-multi-player's `insert_workflow` remaps node ids to colon-bearing strings (`insert:<opId>:root:node:<id>`) that are not subgraph scoping, so `executionIdFromState` keeps a root-owned node's id whole through `createLeafNodeExecutionId`; subgraph-owned nodes still go through strict segment splitting. Code that splits ids on `:` first decides whether the node is root-owned.
- Runtime node ids are branded strings; `serializeNodeId` narrows integer-like ids back to numbers for the workflow JSON, while the API prompt keys nodes by string. The type mismatch is intentional.

## Slots and legacy link mirrors

- Assigning `LGraphNode.inputs` or `outputs` splices in place, because the Vue renderer tracks the `shallowReactive` array identity; replacing slot arrays or slot objects breaks Vue updates.
- `_setConcreteSlots` upgrades duck-typed entries in place so `indexOf(slot)` keeps working, and leaves concrete entries untouched so per-frame calls do not invalidate subscribers.
- The `NodeSlot` constructor returns its `shallowReactive` proxy so in-place renames and retypes reach Vue.
- Slot link mirrors (`input.link`, `output.links`) are derived from link records; `NodeInputSlot.link` returns `linkIdOf(this)`.
- `addInput`, `addOutput` and the slot constructors strip stale `link`/`links` mirrors from saved slot objects before `Object.assign`, so deprecated setters are not triggered. A file whose mirror disagrees with its record loads with the record winning, so repair tools such as rgthree's `link_fixer` can only still find orphan records whose endpoints are both missing. The stripping can go once the deprecated mirrors are removed.
- Slot index helpers are module functions, not prototype getters, because a getter-only property would collide with `Object.assign` of a serialised slot carrying the same key.
- Writes through the legacy mirrors can only remove links, so extensions cannot create links through them. Array presence is preserved: an explicit `links: []`, or an array emptied by disconnects, stays an empty array rather than becoming `null`.
- Links identify their target by slot index; reordering a node's inputs makes each slot pick up whichever link targets its new position.
- Node packs rebuild `node.widgets` and replace or trim `node.inputs` by writing the arrays directly (for example `updateInputLabels` and `trimEmptyAutogrowSlots` in mobcat40/ComfyUI-PromptChain); these patterns stay supported and tested.
- Nodes without widgets (for example unrecognised node types) lay out converted widget inputs as ordinary inputs.
- Widget lookup for a slot prefers the slot's direct `_widget`, because names can repeat across promoted inputs.
- In Vue mode promoted widget inputs have no DOM slot, so `input.pos` is the fallback for `getSlotPosition`, and `drawNode` still computes slot metrics for hit-testing and links although it draws nothing.
- `onConnectionsChange` also fires for connections restored during deserialisation.
- Only `hideOutputImages === false` enables the default executed-output preview in Vue mode.

## Configure and add

- `getGraphLoadGeneration` increases each time `beginGraphLoad` runs on a graph, so a consumer can tell that the same `LGraph` object was reconfigured in place by a later workflow load.
- `LGraph.configure` adds all nodes to the graph before any node configures, because `configure` cannot create links otherwise and nodes must be able to reach each other.
- `LGraph.add` sets the ghost flag before the node registers so its stored state carries it; layout attachment and the version bump run after `onNodeAdded`, so hooks it defers run before those writes flush to Vue. Tests cover this order.
- `configure` adopts the payload's graph id (`_configureBase`), while `clear` drops only entries keyed by the previous id, so `configure` clears graph-scoped stores for the incoming id; otherwise leftover entries would be re-adopted instead of read from the payload.
- `detachSerialisedLinks` removes serialised link ids from slots before configure, because the destination graph's link map may hold unrelated links with the same ids.
- When a payload node's id collides and `attachNodeToStores` remints it, `configure` records requested → final ids (`remintLinkRemap.ts`) and repoints only payload links, never incumbent links, before nodes configure their slots; otherwise links attach to the incumbent or dangle.
- The remint remap applies only to unambiguous remints: when several payload nodes request the same id, links stay on the first claimant. Each endpoint is looked up once against requested ids, so chained remints stay correct.
- `LGraph.configure` wraps its body in `try`/`finally` with no `catch`, so a throw leaves the graph partly populated. `LGraph.failedConfigure.test.ts` pins today's behaviour; its tests titled LEAK describe leaks, not intent.
- `LGraph.configure` pairs `beginNamedValuesShadowDiffLoad` with `endNamedValuesShadowDiffLoad` in its `finally`; a skipped end leaves `loadDepth` raised and silences every later shadow-diff summary.
- When a duplicate link id is rejected at registration, slot realignment follows the rejected alias through to the registered link.
- Group widgets (dynamic combos) name child inputs `<group>.<key>` and hand each link to the new input of the same name when their value changes. `realignGroupWidgetChildLinks` and `realignInputLinkSlots` realign links by name before group values apply (the definition lays out the default option's children while `target_slot` counts the serialized layout), with ordinary inputs in the same atomic batch, because a link on the wrong slot would be dropped and, through a subgraph boundary, demote the promoted widget.
- Autogrow groups are excluded from the early realignment pass because they renumber slots during configure; their links are realigned in configure's final pass. Ownership comes from the `applyAutogrow` registry, not from a dotted name, since any input name may contain a dot.

## Serialisation

- `LGraph`, `LGraphCanvas` and `NodeSlot` define `toJSON` to avoid circular references; the canvas is never serialised in place of its graph.
- `asSerialisable` returns a shallow copy for immediate serialisation or `structuredClone`; callers discard it.
- `LGraphNode.clone` deep-clones `serialize()` output because it returns shared containers.
- `LGraph.config` holds only serialisable values.
- `_configureBase` deletes `extra.linkExtensions` on load, and a `reroutes` key that survived the load keeps its earlier position, so for a workflow that load normalisation leaves unchanged, a save after a load can differ from the input only in `extra` key order. Snapshots and round-trip tests compare structurally, not as bytes; the save reaches a fixed point at the second save.
- In schema 0.4 the reroute a link passes through is not stored on the link; `serialize()` rebuilds it into `extra.linkExtensions`, which needs its own preservation checks.

## Load normalisation

- A node whose type is not registered loads as an errored placeholder `LGraphNode` that serialises its original data, so a round trip preserves it; registering the type later does not upgrade it, and the real node appears only on the next load.
- When two links contend for one target slot, `normalizeConfiguredTopology` keeps one survivor and remaps every reference (`input.link`, `output.links`, subgraph boundary `linkIds`, reroute `linkIds`, `linkExtensions`) through `remapLinkReferences`. With a shared origin, `links[]` order decides the survivor; with different origins, the link named by `input.link` wins.
- Subgraph definitions nested in another definition's `definitions.subgraphs` are normalised into the flat top-level list and the nested list is cleared; callers read only the flat list.
- `zSparseSubgraphDefinition` and `zLegacyLoadableNode` validate only what `LGraph.createSubgraphs` and `LGraph.configure` traverse: a document-minted subgraph definition may omit every other field, and a loadable node needs only a type and an id.

## `widgets_values`

- The workflow schema's `widgets_values` accepts the object form, which VideoHelperSuite nodes use for dynamic widgets, and keeps `null` entries in both forms because `LGraphNode.serialize` writes `val ?? null`. Schema changes keep both.
- `LiteGraph.namedValuesRestore` is temporary: named widget-value restore is planned to become the default, and the flag removed.
- Some custom nodes (for example VideoHelperSuite) replace `ISerialisedNode.widgets_values` at runtime with an array-like object offering only length and index access; code does not call array methods on it.

## Node and group geometry

- `LGraphNode.pos` is not the top-left of the node bounds: the title bar is drawn above `pos`, so snap guides (`drawSnapGuide`) and other bounds logic offset by the difference.
- `Rectangle` is a `Float64Array` and its `pos` and `size` are subarray views on the same buffer, so writing them writes the rectangle; code that normalizes an `LGraphGroup` writes through `pos` and `size` instead of replacing them.
- `LGraphGroup.recomputeInsideNodes()` selects nodes by the centre of their bounding box, not by `pos`, so group membership depends on node size as well as position.
- `LGraphGroup.resizeTo` (fit to contents) deliberately does not clamp to `LGraphGroup.minWidth`, so a group fitted to small contents may be narrower than the minimum.
