# Graph clipboard notes

Constraints that code in the `graph-clipboard` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Copy

- The node context-menu Copy writes the canvas clipboard (`copyToCanvasClipboard`), not the OS clipboard.

## Subgraph paste

- The clipboard serialises only the inbound links of copied nodes (`serializeItems`), so a pasted copy has an outbound link only to a downstream node copied with it, which `createClipboardLink` reconnects.

## Subgraph definition cloning

- Pasting a subgraph node always clones its subgraph definition instead of sharing the existing entry in `rootGraph.subgraphs`, so copy-paste instances are related only through the root graph and editing inside one never changes the other, because a shared definition would silently propagate edits and couple promoted widget state keyed through the definition.
- Deleting either the pasted copy or the original leaves the survivor intact, independent of deletion order.
- A workflow can hold several equivalent subgraph definitions; deduplicating them is a separate operation.
