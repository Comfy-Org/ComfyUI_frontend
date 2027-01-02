# Graph traversal and addressing notes

Constraints that code in the `graph-traversal` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Detached nodes

- `LGraph.remove` clears `node.graph` before `onNodeRemoved` fires; graph teardown and subgraph release fire it before clearing. `getExecutionIdByNode` returns `null` for a detached node, so removal hooks use `getExecutionIdForNodeInGraph`, which takes the graph explicitly, and never assume `node.graph` is set.
