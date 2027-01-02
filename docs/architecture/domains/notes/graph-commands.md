# Graph commands notes

Constraints that code in the `graph-commands` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Doc-bound probe

- Litegraph learns which root graph is bound to the agent's document through a probe the app registers in `docBoundGraphs.ts` and litegraph pulls at mint time, because litegraph must not import the app layer and pulling keeps no second copy of the binding state.
- `attachDocOpMinter` is the only probe registrant, so a graph mints from the shared-safe id range exactly when its edits go to the document (see ADR-GRAPH-MODEL-doc-bound-graphs-mint-node-ids-disjoint-from-the-agent).

## Graph intents

- `graphIntents` announces mutations from the graph-API funnel (`LGraph.add`, `remove`, `_addLink`, `_removeLink`, `clear`, widget value seam) with provenance for the agent's doc minter. Provenance is a synchronous innermost-wins scope: `configure` is `load`, the CRDT applier is `agent-remote`, everything else `local`.
- `NodeFieldWrite` mirrors wire `set_node_field` fields; a `null` flag returns the flag to absent.
- `withGraphIntentSourceForRootGraph` tags only intents raised inside that root graph; intents from another graph keep the enclosing source.
- `collectingSeveredLinks` folds `disconnect` intents into the severed list, so a node removal is one command.
