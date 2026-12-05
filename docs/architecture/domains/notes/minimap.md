# Minimap notes

Constraints that code in the `minimap` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Decoration layers

- Decoration producers own which nodes are decorated and when their layer is disposed; the minimap alone owns projection, palette, paint order and animation scheduling.
- Registering a decoration id that is already held is reported as a producer bug, but the newest registrant takes the id over, because handing it a no-op layer left the surviving producer unable to paint for the rest of the session.
- A displaced decoration layer is marked disposed, so its own `dispose()` returns early instead of deleting the replacement and its `replace()` calls stop mutating anything.
