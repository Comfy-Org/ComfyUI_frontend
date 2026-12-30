import type {
  LGraph,
  LGraphCanvas,
  LGraphNode,
  Vector2,
} from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { withNodeAddSource } from '@/platform/telemetry/nodeAdded/nodeAddSource'

import { liveSlotByName } from './graphTransfer'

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

export function deserializeIntoGraph(
  data: string,
  graph: LGraph,
  position: Readonly<Vector2>,
): LGraphNode[] {
  const deserialized = JSON.parse(data)
  const nodesBySourceIndex: (LGraphNode | null)[] = []
  const savedInputNames: string[][] = []
  const savedOutputNames: string[][] = []
  const topLeft = topLeftPosition(deserialized.nodes, position)
  for (const info of deserialized.nodes) {
    const node = LiteGraph.createNode(info.type, undefined, {
      targetGraph: graph,
    })
    nodesBySourceIndex.push(node)
    savedInputNames.push(
      (info.inputs ?? []).map(({ name }: { name: string }) => name),
    )
    savedOutputNames.push(
      (info.outputs ?? []).map(({ name }: { name: string }) => name),
    )
    if (!node) continue

    node.configure(info)

    node.pos = [
      node.pos[0] + position[0] - topLeft[0],
      node.pos[1] + position[1] - topLeft[1],
    ]

    if (!withNodeAddSource('paste', () => graph.add(node, true)))
      nodesBySourceIndex[nodesBySourceIndex.length - 1] = null
  }

  for (const info of deserialized.links) {
    const [outIndex, outSlot, inIndex, inSlot] = info
    const outNode = outIndex != null ? nodesBySourceIndex[outIndex] : undefined

    const inNode = nodesBySourceIndex[inIndex]
    if (outNode && inNode)
      outNode.connect(
        liveSlotByName(
          outNode.outputs,
          savedOutputNames[outIndex]?.[outSlot],
          outSlot,
        ),
        inNode,
        liveSlotByName(
          inNode.inputs,
          savedInputNames[inIndex]?.[inSlot],
          inSlot,
        ),
      )
    else console.warn('Warning, nodes missing on pasting')
  }
  const createdNodes = nodesBySourceIndex.filter(
    (node): node is LGraphNode => node !== null,
  )
  return createdNodes
}

/** Inserts legacy relative-index payloads, configuring nodes before graph attachment. */
export function deserializeAndCreate(data: string, canvas: LGraphCanvas): void {
  if (!data) return

  const { graph, graph_mouse } = canvas
  if (!graph) return
  canvas.emitBeforeChange()
  try {
    graph.beforeChange()
    canvas.selectNodes(deserializeIntoGraph(data, graph, graph_mouse))
    graph.afterChange()
  } finally {
    canvas.emitAfterChange()
  }
}
