# Graph commands notes

Constraints that code in the `graph-commands` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Doc-bound probe

- Litegraph learns which root graph is bound to the agent's document through a probe the app registers in `docBoundGraphs.ts` and litegraph pulls at mint time, because litegraph must not import the app layer and pulling keeps no second copy of the binding state.
- `attachDocOpMinter` is the only probe registrant, so a graph mints from the shared-safe id range exactly when its edits go to the document (see ADR-GRAPH-MODEL-0090).
