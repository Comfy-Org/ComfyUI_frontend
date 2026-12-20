import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type {
  ISerializedGraph,
  ISerializedNode,
} from '@comfyorg/graph-model/serialisation'

function toWorkflowNode({ flags, ...node }: ISerializedNode) {
  return { ...node, flags: { ...flags } }
}

export function toWorkflowJson({
  nodes,
  ...rest
}: ISerializedGraph): WorkflowJSON {
  return { ...rest, nodes: nodes.map(toWorkflowNode) }
}
