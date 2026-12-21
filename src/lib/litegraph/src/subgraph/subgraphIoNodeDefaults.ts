import type { ExportedSubgraphIONode } from '@comfyorg/graph-model/serialisation'

import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'

const IO_NODE_WIDTH = 75
const IO_NODE_HEIGHT = 100
const IO_NODE_GAP = 100

interface PlacedNode {
  pos?: ArrayLike<number>
  size?: ArrayLike<number>
}

interface IoNodeSource {
  inputNode?: ExportedSubgraphIONode
  outputNode?: ExportedSubgraphIONode
  nodes?: readonly PlacedNode[]
}

function interiorBounds(nodes: readonly PlacedNode[] = []) {
  const placed = nodes.flatMap(({ pos, size }) =>
    pos && pos.length >= 2
      ? [{ x: pos[0], y: pos[1], right: pos[0] + (size?.[0] ?? 0) }]
      : [],
  )
  if (placed.length === 0) return { left: 0, top: 0, right: 0 }
  return {
    left: Math.min(...placed.map(({ x }) => x)),
    top: Math.min(...placed.map(({ y }) => y)),
    right: Math.max(...placed.map(({ right }) => right)),
  }
}

/**
 * A document-minted definition may omit its input or output node. Place a
 * missing one beside the interior nodes instead of refusing the definition.
 */
export function subgraphIoNodes(data: IoNodeSource): {
  inputNode: ExportedSubgraphIONode
  outputNode: ExportedSubgraphIONode
} {
  if (data.inputNode && data.outputNode) {
    return { inputNode: data.inputNode, outputNode: data.outputNode }
  }
  const { left, top, right } = interiorBounds(data.nodes)
  return {
    inputNode: data.inputNode ?? {
      id: SUBGRAPH_INPUT_ID,
      bounding: [
        left - IO_NODE_GAP - IO_NODE_WIDTH,
        top,
        IO_NODE_WIDTH,
        IO_NODE_HEIGHT,
      ],
    },
    outputNode: data.outputNode ?? {
      id: SUBGRAPH_OUTPUT_ID,
      bounding: [right + IO_NODE_GAP, top, IO_NODE_WIDTH, IO_NODE_HEIGHT],
    },
  }
}
