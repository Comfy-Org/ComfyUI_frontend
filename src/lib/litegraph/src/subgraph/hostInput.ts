import type {
  SubgraphInput,
  SubgraphNode,
} from '@comfyorg/graph-model/entityRegistry'

export function hostInputOf(
  subgraphNode: SubgraphNode,
  subgraphInput: SubgraphInput | undefined,
) {
  return (
    subgraphInput &&
    subgraphNode.inputs.find((input) => input._subgraphSlot === subgraphInput)
  )
}
