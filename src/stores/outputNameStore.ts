import { z } from 'zod'

import type { LGraph, LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'

import { defineWidgetComponentStore } from './widgetComponentStore'

const outputNameText = z.string().trim().min(1)
const outputName = z.object({ name: outputNameText, label: outputNameText })

/** One name an output holds: a unique `name` and the `label` users and its getters see. */
export type OutputName = z.infer<typeof outputName>

/** The names given to output slots, kept in `properties.outputNames` keyed by `#` and slot index, like the output's links. */
export const useOutputNameStore = defineWidgetComponentStore({
  id: 'outputName',
  wireKey: 'outputNames',
  schema: z.array(outputName).min(1),
  encode: (names) => names.map(({ name, label }) => ({ name, label }))
})

/** The component key of a node's output. */
export function outputKey(
  graph: Pick<LGraph, 'rootGraph'>,
  node: Pick<LGraphNode, 'id'>,
  slot: number
): WidgetId {
  return widgetId(graph.rootGraph.id, node.id, `#${slot}`)
}
