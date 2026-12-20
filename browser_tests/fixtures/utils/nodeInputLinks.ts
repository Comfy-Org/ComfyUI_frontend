import { toNodeId } from '@comfyorg/graph-model/nodeId'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'

export interface ConnectedInput {
  name: string
  originNodeId: string
}

export async function getInputNames(
  comfyPage: ComfyPage,
  nodeId: string,
  namePrefix: string,
): Promise<string[]> {
  return comfyPage.page.evaluate(
    ({ nodeId, namePrefix }) => {
      const node = window.app!.canvas.graph!.getNodeById(nodeId)
      if (!node) throw new Error(`Node ${nodeId} not found`)

      return node.inputs
        .map((input) => input.name)
        .filter((name) => name.startsWith(namePrefix))
    },
    { nodeId: toNodeId(nodeId), namePrefix },
  )
}

export async function getConnectedInputs(
  comfyPage: ComfyPage,
  nodeId: string,
  namePrefix: string,
): Promise<ConnectedInput[]> {
  return comfyPage.page.evaluate(
    ({ nodeId, namePrefix }) => {
      const graph = window.app!.canvas.graph!
      const node = graph.getNodeById(nodeId)
      if (!node) throw new Error(`Node ${nodeId} not found`)

      return node.inputs.flatMap((input, index) => {
        if (!input.name.startsWith(namePrefix)) return []
        const link = node.getInputLink(index)
        if (!link) return []
        return [{ name: input.name, originNodeId: String(link.origin_id) }]
      })
    },
    { nodeId: toNodeId(nodeId), namePrefix },
  )
}

export interface AutogrowInputGroup {
  slotNames: string[]
  connections: ConnectedInput[]
  trailingSlotIndex: number
}

export async function readAutogrowInputGroup(
  comfyPage: ComfyPage,
  nodeId: string,
  namePrefix: string,
): Promise<AutogrowInputGroup> {
  const [slotNames, connections] = await Promise.all([
    getInputNames(comfyPage, nodeId, namePrefix),
    getConnectedInputs(comfyPage, nodeId, namePrefix),
  ])
  return {
    slotNames,
    connections,
    trailingSlotIndex: connections.length,
  }
}
