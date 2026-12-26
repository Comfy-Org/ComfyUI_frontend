# Node type registration notes

Constraints that code in the `node-type-registration` domain must keep. Edit this file with the code it describes; decisions that pass the ADR test go in `docs/adr/`.

## Registration order

- `litegraphService` sets `comfyClass` before `beforeRegisterNodeDef` because extensions expect it, and assigns `category` and `title` after `LiteGraph.registerNodeType`, which overwrites them.
- Late registration (installing an extension mid-session) must not touch existing node entities.
- Unknown node types load as a bare `LGraphNode` carrying the original serialisation, so saving never drops them.

## Dev-only and subgraph types

- `skip_list` on registered `dev_only` types follows the DevMode setting so LiteGraph's context menu hides dev-only nodes. Subgraph types registered by `litegraphService` always set `skip_list`, independent of DevMode.
