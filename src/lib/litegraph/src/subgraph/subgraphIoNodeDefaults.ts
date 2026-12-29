import type { SerializedNodeId } from '@comfyorg/graph-model/nodeId'
import type { ExportedSubgraphIONode } from '@comfyorg/graph-model/serialisation'

import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'

const IO_NODE_WIDTH = 75
const IO_NODE_HEIGHT = 100
const IO_NODE_GAP = 100

type Bounding = ExportedSubgraphIONode['bounding']

interface PlacedNode {
  pos?: ArrayLike<unknown>
  size?: ArrayLike<unknown>
}

interface IoNodeRecord {
  id?: SerializedNodeId
  bounding?: ArrayLike<unknown>
  pinned?: boolean
}

interface IoNodeSource {
  inputNode?: IoNodeRecord | null
  outputNode?: IoNodeRecord | null
  nodes?: readonly PlacedNode[]
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isBounding(values: unknown[]): values is Bounding {
  return values.length === 4 && values.every(isFiniteNumber)
}

function finiteBounding(
  bounding: ArrayLike<unknown> | undefined,
): Bounding | undefined {
  if (bounding?.length !== 4) return undefined
  const values = Array.from(bounding)
  return isBounding(values) ? values : undefined
}

function finiteNodePlacement({ pos, size }: PlacedNode) {
  const x = pos?.[0]
  const y = pos?.[1]
  if (!isFiniteNumber(x) || !isFiniteNumber(y)) return []
  const width = size?.[0]
  const right = x + (isFiniteNumber(width) ? width : 0)
  return Number.isFinite(right) ? [{ x, y, right }] : []
}

type Placement = ReturnType<typeof finiteNodePlacement>[number]

function placementX(node: Placement) {
  return node.x
}

function placementY(node: Placement) {
  return node.y
}

function placementRight(node: Placement) {
  return node.right
}

function interiorBounds(nodes: readonly PlacedNode[]) {
  const placed = nodes.flatMap(finiteNodePlacement)
  if (placed.length === 0) return { left: 0, top: 0, right: 0 }
  return {
    left: Math.min(...placed.map(placementX)),
    top: Math.min(...placed.map(placementY)),
    right: Math.max(...placed.map(placementRight)),
  }
}

type IoNodeOptions = {
  record: IoNodeRecord | null | undefined
  id: SerializedNodeId
  fallback: () => Bounding
}

function ioNode({
  record,
  id,
  fallback,
}: IoNodeOptions): ExportedSubgraphIONode {
  return {
    id: record?.id ?? id,
    bounding: finiteBounding(record?.bounding) ?? fallback(),
    ...(record?.pinned === undefined ? {} : { pinned: record.pinned }),
  }
}

export function subgraphIoNodes(data: IoNodeSource): {
  inputNode: ExportedSubgraphIONode
  outputNode: ExportedSubgraphIONode
} {
  const bounds = () => interiorBounds(data.nodes ?? [])
  return {
    inputNode: ioNode({
      record: data.inputNode,
      id: SUBGRAPH_INPUT_ID,
      fallback: () => {
        const { left, top } = bounds()
        return [
          left - IO_NODE_GAP - IO_NODE_WIDTH,
          top,
          IO_NODE_WIDTH,
          IO_NODE_HEIGHT,
        ]
      },
    }),
    outputNode: ioNode({
      record: data.outputNode,
      id: SUBGRAPH_OUTPUT_ID,
      fallback: () => {
        const { right, top } = bounds()
        return [right + IO_NODE_GAP, top, IO_NODE_WIDTH, IO_NODE_HEIGHT]
      },
    }),
  }
}
