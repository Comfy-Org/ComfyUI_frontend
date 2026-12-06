# Subgraph blueprints notes

Constraints that code in the `subgraph-blueprints` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Blueprint workflows

- `subgraphStore` never unloads blueprint workflows, because a blueprint must stay loaded to be added to a graph.
- A node definition with `isGlobal: true` is a global, installed blueprint, not one the user created.
- A blueprint's metadata lives in `workflow.extra` in the saved file and in the subgraph's `extra` while editing: `load` copies it into the subgraph's `extra` (except `workflowRendererVersion`) so edits through `canvas.subgraph.extra` see it, and `save`/`saveAs` move it back to `workflow.extra` before writing, then reload the blueprint with `force` so its `initialState` carries the saved metadata.
