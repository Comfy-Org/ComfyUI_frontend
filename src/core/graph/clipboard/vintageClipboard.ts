import type { ClipboardItems } from '@comfyorg/graph-model/serialisation'
import {
  zClipboardItems,
  zComfyNode,
} from '@comfyorg/graph-model/workflowSchema'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { reportError } from '@comfyorg/telemetry/reportError'
import { z } from 'zod'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import type {
  LGraph,
  LGraphCanvas,
  Vector2,
} from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { withNodeAddSource } from '@/platform/telemetry/nodeAdded/nodeAddSource'

import { liveSlotByName } from './graphTransfer'
import { workflowToClipboardItems } from './workflowToClipboardItems'

function topLeftPosition(
  nodes: readonly { pos?: Readonly<Vector2> }[],
  fallback: Readonly<Vector2>,
): Vector2 {
  const topLeft: Vector2 = [Infinity, Infinity]
  for (const { pos = fallback } of nodes) {
    if (topLeft[0] > pos[0]) topLeft[0] = pos[0]
    if (topLeft[1] > pos[1]) topLeft[1] = pos[1]
  }
  return Number.isFinite(topLeft[0]) && Number.isFinite(topLeft[1])
    ? topLeft
    : [fallback[0], fallback[1]]
}

const vintageClipboard = z.object({
  nodes: z.array(zComfyNode.partial().required({ type: true })),
  links: z.array(
    z
      .tuple([
        z.number().int().nullable(),
        z.number().int(),
        z.number().int(),
        z.number().int(),
      ])
      .rest(z.unknown()),
  ),
  groupNodes: z.unknown().optional(),
  extra: z.object({ groupNodes: z.unknown().optional() }).optional(),
})

function createOrdinaryTemplate(
  nodes: z.infer<typeof vintageClipboard>['nodes'],
  links: z.infer<typeof vintageClipboard>['links'],
  graph: LGraph,
  position: Readonly<Vector2>,
) {
  const topLeft = topLeftPosition(nodes, position)
  const savedInputNames = nodes.map(({ inputs }) =>
    inputs?.map(({ name }) => name),
  )
  const savedOutputNames = nodes.map(({ outputs }) =>
    outputs?.map(({ name }) => name),
  )
  const created = nodes.map((info) => {
    const node = LiteGraph.createNode(info.type, undefined, {
      targetGraph: graph,
    })
    if (!node) return
    const ordinary = zClipboardItems.safeParse({
      nodes: [
        {
          id: node.id,
          pos: node.pos,
          size: node.size,
          flags: node.flags,
          order: node.order,
          mode: node.mode,
          ...info,
        },
      ],
    })
    if (!ordinary.success) {
      reportError(ordinary.error, {
        surface: 'graph',
        errorType: 'failure_parsing_node_template',
      })
      return
    }
    const saved = ordinary.data.nodes?.[0]
    if (!saved) return
    node.configure(saved)
    node.pos = [
      node.pos[0] + position[0] - topLeft[0],
      node.pos[1] + position[1] - topLeft[1],
    ]
    withNodeAddSource('paste', () => graph.add(node, true))
    return node
  })
  for (const [origin, originSlot, target, targetSlot] of links) {
    const outNode = origin != null ? created[origin] : undefined
    const inNode = created[target]
    if (outNode && inNode)
      outNode.connect(
        liveSlotByName(
          outNode.outputs,
          origin != null ? savedOutputNames[origin]?.[originSlot] : undefined,
          originSlot,
        ),
        inNode,
        liveSlotByName(
          inNode.inputs,
          savedInputNames[target]?.[targetSlot],
          targetSlot,
        ),
      )
    else console.warn('Warning, nodes missing on pasting')
  }
  return created.filter((node) => node !== undefined)
}

export function deserializeAndCreate(data: string, canvas: LGraphCanvas): void {
  if (!data || !canvas.graph) return

  let decoded: unknown
  try {
    decoded = JSON.parse(data)
  } catch {
    reportError(new Error('Invalid node template JSON'), {
      surface: 'graph',
      errorType: 'failure_parsing_node_template',
    })
    return
  }
  const parsed = vintageClipboard.safeParse(decoded)
  if (!parsed.success) {
    reportError(parsed.error, {
      surface: 'graph',
      errorType: 'failure_parsing_node_template',
    })
    return
  }
  const { nodes, links, groupNodes, extra } = parsed.data
  if (
    !nodes.some(
      ({ type }) =>
        type.startsWith('workflow>') ||
        (type.startsWith('workflow/') &&
          !Object.hasOwn(LiteGraph.registered_node_types, type)),
    )
  ) {
    canvas.emitBeforeChange()
    try {
      canvas.graph.beforeChange()
      canvas.selectNodes(
        createOrdinaryTemplate(nodes, links, canvas.graph, canvas.graph_mouse),
      )
      canvas.graph.afterChange()
    } finally {
      canvas.emitAfterChange()
    }
    return
  }
  const legacyNodes = z
    .array(
      zComfyNode.extend({
        properties: zComfyNode.shape.properties.default({}),
      }),
    )
    .safeParse(nodes)
  if (!legacyNodes.success) {
    reportError(legacyNodes.error, {
      surface: 'graph',
      errorType: 'failure_parsing_node_template',
    })
    useToast().warning(t('toastMessages.legacyGroupMigrationRefused'))
    return
  }
  const targets = new Set<string>()
  for (const [origin, originSlot, target, targetSlot] of links) {
    const targetKey = `${target}:${targetSlot}`
    if (
      (origin !== null && !legacyNodes.data[origin]?.outputs?.[originSlot]) ||
      !legacyNodes.data[target]?.inputs?.[targetSlot] ||
      targets.has(targetKey)
    ) {
      reportError(new Error('Invalid vintage relative link'), {
        surface: 'graph',
        errorType: 'failure_parsing_node_template',
      })
      useToast().warning(t('toastMessages.legacyGroupMigrationRefused'))
      return
    }
    targets.add(targetKey)
  }
  const workflow: ComfyWorkflowJSON = {
    version: 1,
    state: {
      lastNodeId: nodes.length,
      lastLinkId: links.length,
      lastGroupId: 0,
      lastRerouteId: 0,
    },
    nodes: legacyNodes.data.map((node, id) => ({
      ...node,
      id,
      inputs: node.inputs?.map((input) => ({ ...input, link: null })),
      outputs: node.outputs?.map((output) => ({ ...output, links: [] })),
    })),
    links: links.flatMap(([origin, originSlot, target, targetSlot], index) => {
      if (origin === null) return []
      const type = legacyNodes.data[origin]?.outputs?.[originSlot]?.type
      return [
        {
          id: index + 1,
          origin_id: origin,
          origin_slot: originSlot,
          target_id: target,
          target_slot: targetSlot,
          type: type ?? '*',
        },
      ]
    }),
    extra: {
      groupNodes: groupNodes ?? extra?.groupNodes,
    },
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
      errorType: 'failure_parsing_node_template',
    })
    return
  }
  if (!items) return
  withNodeAddSource('paste', () => canvas._deserializeItems(items, {}))
}
