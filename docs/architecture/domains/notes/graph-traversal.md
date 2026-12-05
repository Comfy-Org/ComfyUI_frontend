# Graph traversal and addressing notes

Constraints that code in the `graph-traversal` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Detached nodes

- LiteGraph clears `node.graph` before `onNodeRemoved` fires, so `getExecutionIdForNodeInGraph` takes the graph explicitly and id helpers never assume `node.graph` is set during removal.
