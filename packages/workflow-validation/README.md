# @comfyorg/workflow-validation

Framework-free validation of ComfyUI workflow link topology. Runs in Node or the browser with no runtime dependencies.

## Install

```sh
pnpm add @comfyorg/workflow-validation
```

## Usage

```ts
import {
  describeTopologyError,
  validateLinkTopology,
} from '@comfyorg/workflow-validation'

const errors = validateLinkTopology(workflow)
for (const error of errors) console.error(describeTopologyError(error))
```

`validateLinkTopology` returns an array of `TopologyError`; an empty array means none of the checks below found a problem. Only entries in `graph.links` are checked; dangling node slot references and duplicate link IDs are outside this checker's scope.

## Accepted workflow forms

- Links as tuples `[id, originId, originSlot, targetId, targetSlot, type?]` or objects `{ id, origin_id, origin_slot, target_id, target_slot }`.
- Node IDs may be numbers or strings; a numeric ID matches its string form.
- `null` link entries are ignored. Missing `nodes`, `links`, `inputs` or `outputs` are treated as empty.
- Subgraphs under `definitions.subgraphs` are validated recursively, each with its own node namespace. Inside a subgraph, IDs `-10` and `-20` refer to its virtual input and output nodes and are checked against the subgraph's `inputs` and `outputs` slot counts. Diagnostics carry a `graphPath` whose segments include the subgraph ID.

## Checks

Missing origin or target node, slot index out of bounds, link absent from the origin output, and target input pointing at a different link.

## Non-goals

Validation never mutates or repairs the workflow.
