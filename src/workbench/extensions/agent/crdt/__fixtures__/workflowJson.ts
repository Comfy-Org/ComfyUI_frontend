import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type {
  ISerialisedGraph,
  ISerialisedNode,
} from '@comfyorg/graph-model/serialisation'

function toWorkflowNode({ flags, ...node }: ISerialisedNode) {
  return { ...node, flags: { ...flags } }
}

export function toWorkflowJson({
  nodes,
  ...rest
}: ISerialisedGraph): WorkflowJSON {
  return { ...rest, nodes: nodes.map(toWorkflowNode) }
}
