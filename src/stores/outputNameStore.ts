import { z } from 'zod'

import type {
  LGraph,
  LGraphNode,
  Subgraph
} from '@comfyorg/graph-model/entityRegistry'
import type { ISlotType } from '@comfyorg/graph-model/interfaces'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { uniqueNames, widgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'

import { defineWidgetComponentStore } from './widgetComponentStore'

const outputNameText = z.string().trim().min(1)
const outputName = z.object({ name: outputNameText, label: outputNameText })

/** One name an output holds: a unique `name` and the `label` users and its getters see. */
export type OutputName = z.infer<typeof outputName>

const outputNameComponent = {
  wireKey: 'outputNames',
  schema: z.array(outputName).min(1),
  encode: (names: OutputName[]) =>
    names.map(({ name, label }) => ({ name, label }))
}

export const useOutputNameStore = defineWidgetComponentStore({
  ...outputNameComponent,
  id: 'outputName'
})

export const useSubgraphInputNameStore = defineWidgetComponentStore({
  ...outputNameComponent,
  id: 'subgraphInputName'
})

function slotKeys(
  graph: Pick<LGraph, 'rootGraph'>,
  owner: NodeId,
  slots: readonly { name: string; type: ISlotType }[]
): WidgetId[] {
  return uniqueNames(slots.map(({ name, type }) => name || `#${type}`)).map(
    (name) => widgetId(graph.rootGraph.id, owner, name)
  )
}

/** The component key of each output, by slot: its slot name, or `#` and its type for an output without one, made unique like widget names. */
export function outputKeys(
  graph: Pick<LGraph, 'rootGraph'>,
  node: Pick<LGraphNode, 'id' | 'outputs'>
): WidgetId[] {
  return slotKeys(graph, node.id, node.outputs)
}

/** The owner a subgraph's input names are stored under: the subgraph itself, since every subgraph's input node has the same ID. */
export function subgraphInputOwner(subgraph: Pick<Subgraph, 'id'>): NodeId {
  return toNodeId(subgraph.id)
}

/** The component key of each of a subgraph's inputs, by slot, like {@link outputKeys}. */
export function subgraphInputKeys(
  subgraph: Pick<Subgraph, 'rootGraph' | 'id' | 'inputs'>
): WidgetId[] {
  return slotKeys(subgraph, subgraphInputOwner(subgraph), subgraph.inputs)
}

export function keepSubgraphInputNames(
  subgraph: Subgraph,
  inputs: Readonly<Subgraph['inputs']> = subgraph.inputs
): () => void {
  const store = useSubgraphInputNameStore()
  const keys = slotKeys(subgraph, subgraphInputOwner(subgraph), inputs)
  const names = new Map(
    inputs.map((input, slot) => [input.id, store.get(keys[slot])])
  )
  return () => {
    store.clearNode(subgraph.rootGraph.id, subgraphInputOwner(subgraph))
    const nextKeys = subgraphInputKeys(subgraph)
    for (const [slot, input] of subgraph.inputs.entries()) {
      const previous = names.get(input.id)
      store.set(nextKeys[slot], previous && [...previous])
    }
  }
}
