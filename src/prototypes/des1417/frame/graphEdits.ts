import { toNodeId } from '@comfyorg/graph-model/nodeId'

import { setNodeWidgetValue } from '@/core/graph/widgets/nodeWidgetValues'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { EditOp } from '@/prototypes/des1417/bridge'

/** Makes one edit in a real graph, open or not. Returns the node it changed. */
export function applyEdit(graph: LGraph, op: EditOp): number | null {
  switch (op.kind) {
    case 'addNode': {
      const node = LiteGraph.createNode(op.type)
      if (!node) return null
      node.id = toNodeId(op.id)
      node.pos = op.pos
      if (op.size) node.setSize(op.size)
      graph.add(node)
      return op.id
    }
    case 'removeNode': {
      const node = graph.getNodeById(toNodeId(op.nodeId))
      if (!node) return null
      graph.remove(node)
      return op.nodeId
    }
    case 'setWidget': {
      const node = graph.getNodeById(toNodeId(op.nodeId))
      if (!node || !setNodeWidgetValue(node, op.name, op.value)) return null
      return op.nodeId
    }
    case 'connect': {
      const from = graph.getNodeById(toNodeId(op.from))
      const to = graph.getNodeById(toNodeId(op.to))
      const slot = to?.findInputSlot(op.input) ?? -1
      if (!from || !to || slot < 0) return null
      from.connect(op.output, to, slot)
      return op.to
    }
  }
}
