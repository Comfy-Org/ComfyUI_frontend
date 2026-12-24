import type { ISlotType } from '@comfyorg/graph-model/interfaces'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { UUID } from '@comfyorg/graph-model/uuid'
import { uniqueNames, widgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { z } from 'zod'

import type { OwnerGraph } from './graphOwner'
import { defineWidgetComponentStore } from './widgetComponentStore'

const outputNameText = z.string().trim().min(1)
const outputName = z.object({ name: outputNameText, label: outputNameText })

/** One name an output holds: a unique `name` and the `label` users and its getters see. */
export type OutputName = z.infer<typeof outputName>

const outputNameComponent = {
  wireKey: 'outputNames',
  schema: z.array(outputName).min(1),
  encode: (names: OutputName[]) =>
    names.map(({ name, label }) => ({ name, label })),
}

/** The names given to output slots, kept in `properties.outputNames` keyed by output name, or `#` and type for an output without one. */
export const useOutputNameStore = defineWidgetComponentStore({
  ...outputNameComponent,
  id: 'outputName',
})

/** The names given to a subgraph's inputs, kept in the subgraph's `extra.outputNames` keyed by input ID. */
export const useSubgraphInputNameStore = defineWidgetComponentStore({
  ...outputNameComponent,
  id: 'subgraphInputName',
})

/** The component key of each output, by slot: its slot name, or `#` and its type for an output without one, made unique like widget names. */
export function outputKeys(
  graph: Pick<OwnerGraph, 'rootGraph'>,
  node: {
    readonly id: NodeId
    readonly outputs: readonly { name: string; type: ISlotType }[]
  },
): WidgetId[] {
  return uniqueNames(
    node.outputs.map(({ name, type }) => name || `#${type}`),
  ).map((name) => widgetId(graph.rootGraph.id, node.id, name))
}

/** The owner a subgraph's input names are stored under: the subgraph itself, since every subgraph's input node has the same ID. */
export function subgraphInputOwner(subgraph: { readonly id: UUID }): NodeId {
  return toNodeId(subgraph.id)
}

/** The component key of each of a subgraph's inputs, by slot: the input's ID, so a name stays with its input when inputs are added, removed, or reordered. */
export function subgraphInputKeys(
  subgraph: Pick<OwnerGraph, 'id' | 'rootGraph'> & {
    readonly inputs: readonly { readonly id: UUID }[]
  },
): WidgetId[] {
  return subgraph.inputs.map(({ id }) =>
    widgetId(subgraph.rootGraph.id, subgraphInputOwner(subgraph), id),
  )
}
