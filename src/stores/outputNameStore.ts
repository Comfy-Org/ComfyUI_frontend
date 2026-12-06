import { z } from 'zod'

import type { LGraph, LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import { uniqueNames, widgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'

import { defineWidgetComponentStore } from './widgetComponentStore'

const outputNameText = z.string().trim().min(1)
const outputName = z.object({ name: outputNameText, label: outputNameText })

/** One name an output holds: a unique `name` and the `label` users and its getters see. */
export type OutputName = z.infer<typeof outputName>

/** The names given to output slots, kept in `properties.outputNames` keyed by output name, or `#` and type for an output without one. */
export const useOutputNameStore = defineWidgetComponentStore({
  id: 'outputName',
  wireKey: 'outputNames',
  schema: z.array(outputName).min(1),
  encode: (names) => names.map(({ name, label }) => ({ name, label }))
})

/** The component key of each output, by slot: its slot name, or `#` and its type for an output without one, made unique like widget names. */
export function outputKeys(
  graph: Pick<LGraph, 'rootGraph'>,
  node: Pick<LGraphNode, 'id' | 'outputs'>
): WidgetId[] {
  return uniqueNames(
    node.outputs.map(({ name, type }) => name || `#${type}`)
  ).map((name) => widgetId(graph.rootGraph.id, node.id, name))
}
