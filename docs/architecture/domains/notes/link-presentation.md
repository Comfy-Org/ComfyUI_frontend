# Link presentation notes

Constraints that code in the `link-presentation` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Store contents

- `linkPresentationStore` holds only non-default entries, so its contents are exactly the set serialisation writes.

## Wire endpoints

- A link's `centerPos` and `centerAngle` are stored by the path renderer for link hit detection and the link menu.
- Undo and redo reload the graph and drop DOM-measured slot offsets while the Vue node stays mounted, so without re-measurement litegraph draws the wire end from its own layout on the wrong row.
