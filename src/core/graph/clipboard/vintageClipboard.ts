import { z } from 'zod'
import { zComfyNode } from '@comfyorg/graph-model/workflowSchema'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import type { ClipboardItems } from '@comfyorg/graph-model/serialisation'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { withNodeAddSource } from '@/platform/telemetry/nodeAdded/nodeAddSource'

import { workflowToClipboardItems } from './workflowToClipboardItems'

const vintageClipboard = z.object({
  nodes: z.array(zComfyNode),
  links: z.array(
    z
      .tuple([
        z.number().int().nullable(),
        z.number().int(),
        z.number().int(),
        z.number().int()
      ])
      .rest(z.unknown())
  ),
  groupNodes: z.unknown().optional(),
  extra: z.object({ groupNodes: z.unknown().optional() }).optional()
})

export function deserialiseAndCreate(data: string, canvas: LGraphCanvas): void {
  if (!data || !canvas.graph) return

  let decoded: unknown
  try {
    decoded = JSON.parse(data)
  } catch (cause) {
    reportError(cause, {
      surface: 'graph',
      errorType: 'failure_parsing_node_template'
    })
    return
  }
  const parsed = vintageClipboard.safeParse(decoded)
  if (!parsed.success) {
    reportError(parsed.error, {
      surface: 'graph',
      errorType: 'failure_parsing_node_template'
    })
    return
  }
  const { nodes, links, groupNodes, extra } = parsed.data
  const workflow: ComfyWorkflowJSON = {
    version: 1,
    state: {
      lastNodeId: nodes.length,
      lastLinkId: links.length,
      lastGroupId: 0,
      lastRerouteId: 0
    },
    nodes: nodes.map((node, id) => ({
      ...node,
      id,
      inputs: node.inputs?.map((input) => ({ ...input, link: null })),
      outputs: node.outputs?.map((output) => ({ ...output, links: [] }))
    })),
    links: links.flatMap(([origin, originSlot, target, targetSlot], index) => {
      if (origin === null) return []
      const type = nodes[origin]?.outputs?.[originSlot]?.type
      return [
        {
          id: index + 1,
          origin_id: origin,
          origin_slot: originSlot,
          target_id: target,
          target_slot: targetSlot,
          type: type ?? '*'
        }
      ]
    }),
    extra: {
      groupNodes:
        groupNodes ?? extra?.groupNodes ?? canvas.graph.extra.groupNodes
    }
  }
  for (const link of workflow.links ?? []) {
    const input =
      workflow.nodes[Number(link.target_id)]?.inputs?.[link.target_slot]
    if (input) input.link = link.id
    const output =
      workflow.nodes[Number(link.origin_id)]?.outputs?.[link.origin_slot]
    if (output) output.links?.push(link.id)
  }
  let items: ClipboardItems | undefined
  try {
    items = workflowToClipboardItems(workflow)
  } catch (cause) {
    reportError(cause, {
      surface: 'graph',
      errorType: 'failure_parsing_node_template'
    })
    return
  }
  if (!items) return
  withNodeAddSource('paste', () => canvas._deserializeItems(items, {}))
}
