# Subgraph blueprints notes

Constraints that code in the `subgraph-blueprints` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Blueprint workflows

- `subgraphStore` never unloads blueprint workflows, because a blueprint must stay loaded to be added to a graph.
- A node definition with `isGlobal: true` is a global, installed blueprint, not one the user created.
