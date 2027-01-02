# Subgraphs notes

Constraints that code in the `subgraphs` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Subgraph definitions on load

- `subgraphDeduplication.ts` de-duplicates node, group and reroute ids across subgraph definitions and the root, because the widget, layout and reroute stores key them per root graph and `GraphCanvas.vue` keys node components by bare id; definitions from older frontends or external tools may number from scratch. Any new id-keyed store scoped per root graph needs the same de-duplication.
- The stores never merge colliding entities: the later registration is rejected and gets a fresh id, every reference is patched, the root keeps the ids it declared and definitions move. A host node's legacy `proxyWidgets` follow its own definition's remap.
- Subgraph definition ids must be UUIDs; `normalizeSubgraphDefinitionIds` replaces legacy ids on load and remaps the node types that reference them.
- Definitions are configured leaves first so a `SubgraphNode` always finds its definition populated; on cycles the original order is kept.

## Conversion and unpacking

- Litegraph does not build node definitions for subgraphs. `LGraph` dispatches `subgraph-created` on the root graph's `events` when it creates a definition, and the listener that `createRootGraph` in `app.ts` installs calls `useSubgraphService().registerNewSubgraph`, which creates the node def and registers the node type. `loadSubgraphs` registers the definitions in a loaded workflow itself, so a root graph without that listener gets no node type for subgraphs created later, such as by conversion or paste.
- `LGraph.convertToSubgraph` removes the original boundary links before the new subgraph configures, because its internal links reuse the boundary links' target slots and the link store registers ids first-wins; a change to that rule needs conversion and unpacking retested.
- `LGraph.convertToSubgraph` reconnects each output link with its own `connectSlots` call, so `withComfyAutogrow`'s swap guard is per slot; a node-wide guard drops the other slots' connects (PM-1496).
- `unpackSubgraph` computes bounds from serialised positions, because interior items are not displayed and have no initialised `boundingRect`.
- `unpackSubgraph` gives groups and reroutes fresh layout ids, because the shared definition may survive the unpack.
- `unpackSubgraph` de-duplicates new links by origin and target slot, to avoid disconnect/reconnect cycles on widget inputs that shift slot indices.
- `unpackSubgraph` strips serialised links before nodes configure, so node callbacks cannot resolve subgraph link ids against unrelated links in the parent graph.

## IO slots

- A `SubgraphInput` is two-sided: an input from the parent graph and an output inside the subgraph, like a reroute; `SubgraphOutput` is the mirror. Code handling subgraph IO must treat each slot as both.
- A `SubgraphOutput` has at most one link.

## Legacy group nodes

- The group-node migration treats combo specs in array form as widgets, and a `forceInput` input is always a socket, matching `litegraphService` (see ADR-SUBGRAPHS-legacy-group-nodes-convert-to-subgraphs-on-load).
- The group-node migration matches internal links by real slot index, falling back to position for unnamed Reroute slots, and processes converted widgets last in index order.
- The group-node migration consumes each outer widget once, so same-named widgets stay paired with their inner node.
- A missing group-node type is reported once per instance.
- Group-node types use the prefix `workflow` with separator `/` (v1) or `>` (v2, since frontend v1.2.63).

## Navigation and viewport

- `subgraphNavigationStore` resets the workflow-switch flag with `setTimeout`, not `requestAnimationFrame`, so it also resets in background tabs, and captures the outgoing viewport in a sync-flush watcher; this stands until the viewport becomes document data as proposed in ADR-GRAPH-DOCUMENT-frontend-document-model.
- `subgraphNavigationStore` keeps a depth counter so overlapping async navigations do not release suppression early, and it blocks re-entrant `navigateToHash` during `router.replace`.
- A failed workflow-load intent during navigation is cleared and the live graph republished.
- Renaming a subgraph node's title from its Vue node header (`handleNodeTitleUpdate`) also sets the subgraph's `name`, because the subgraph breadcrumb takes its item labels from `subgraph.name`.
- Navigating to a locator in another workflow opens that workflow and then re-reads `app.rootGraph`, because the root graph has been swapped.
