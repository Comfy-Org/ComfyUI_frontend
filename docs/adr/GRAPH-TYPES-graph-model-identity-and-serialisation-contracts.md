# ADR-GRAPH-TYPES-graph-model-identity-and-serialisation-contracts: Graph model identity and serialisation contracts

Date: 2026-12-05

## Status

Accepted

## Context

`@comfyorg/graph-model` declares the node identifiers, slot, widget and workflow shapes shared by litegraph, the Vue renderer and extensions. Some rules come from the extension ecosystem or from multiplayer, not from the code. These records were moved out of code comments when the repository adopted a no-comments policy.

## Decision

### Node identifiers (`NodeLocatorId`, `createLeafNodeExecutionId`)

A `NodeLocatorId` (`<subgraph-uuid>:<local-id>`, or `<local-id>` at the root) is the same for every instance of a node inside a subgraph; an execution id changes with the instance path. `createLeafNodeExecutionId` keeps a single root-level id whole even when it contains colons, because comfy-multi-player's `insert_workflow` remaps ids to forms like `insert:<opId>:root:node:<originalId>` and there is no ancestor segment to confuse it with.

### Reroute chains (`RerouteChain`)

Link membership is not stored on a reroute; it is derived from the links' `parentId` chains.

### Widget identity (`ownedWidgetNameKey`)

The same widget object can transiently occupy several array slots during an index-assignment reorder. Identity duplicates are one widget, never a name collision, and are never renamed.

### Promoted widget demotion (`_pendingDemotionToken`)

Demotion is deferred by a microtask so a same-tick reconnect (a rewire) cancels it instead of tearing the widget down and rebuilding it.

### Two serialize flags (`IWidgetOptions.serialize`, `IBaseWidget.serialize`)

`options.serialize` controls inclusion in the API prompt sent for execution; `widget.serialize` controls persistence in the workflow's `widgets_values`. They are independent.

### Panel visibility (`hideInPanel`)

Widgets holding non-syncable state, such as a Three.js viewport, render on the node but not in the right side panel, because a second instance there would diverge.

### `widgets_values` from custom nodes (`ISerialisedNode.widgets_values`)

Some custom nodes replace `widgets_values` with an array-like object (length and index access only), e.g. VideoHelperSuite. Code must not call array methods on it.

### Loader schemas (`zSparseSubgraphDefinition`, `zLegacyLoadableNode`)

These validate only what `LGraph.createSubgraphs` and `LGraph.configure` actually traverse: a document-minted subgraph definition may omit every other field, and a loadable node needs only a type and an id.

## Consequences

Widget, slot and identifier changes must keep these contracts because extensions and multiplayer depend on them; see also ADR-ECS-entity-component-system and ADR-ECS-SLOTS-slot-records-as-the-source-of-truth.
