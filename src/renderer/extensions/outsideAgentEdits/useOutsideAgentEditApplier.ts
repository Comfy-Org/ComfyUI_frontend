import type { NodeId } from '@comfyorg/graph-model/nodeId'

import type { LGraphCanvas, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

import type { OutsideClient } from './outsideAgentClients'
import { isNodeInView } from './outsideAgentEditGeometry'
import { useOutsideAgentEditStore } from './outsideAgentEditStore'
import { useOutsideAgentTabActivity } from './useOutsideAgentTabActivity'

/**
 * Applies an outside client's edit to the open graph and marks the node it
 * touched. Edits land as they are: no glide, no draw-in.
 *
 * Prototype stand-in for the follower that will receive edits from an MCP
 * client. The person's view is never moved by anything here.
 */
export function useOutsideAgentEditApplier() {
  const canvasStore = useCanvasStore()
  const editStore = useOutsideAgentEditStore()
  const tabActivity = useOutsideAgentTabActivity()

  function openCanvas(): LGraphCanvas | null {
    const canvas = canvasStore.canvas
    return canvas?.graph ? canvas : null
  }

  function mark(canvas: LGraphCanvas, client: OutsideClient, nodeId: NodeId) {
    canvas.setDirty(true, true)
    tabActivity.noteEditOnActiveTab(client)
    editStore.markEdit(
      { client, nodeId },
      { offscreen: !isNodeInView(canvas, nodeId) },
    )
  }

  function addNode(
    client: OutsideClient,
    type: string,
    pos: [number, number],
  ): LGraphNode | null {
    const canvas = openCanvas()
    const node = canvas && LiteGraph.createNode(type)
    if (!canvas || !node) return null
    node.pos = pos
    canvas.graph?.add(node)
    mark(canvas, client, node.id)
    return node
  }

  function moveNode(
    client: OutsideClient,
    nodeId: NodeId,
    to: [number, number],
  ) {
    const canvas = openCanvas()
    const node = canvas?.graph?.getNodeById(nodeId)
    if (!canvas || !node) return
    node.pos = to
    mark(canvas, client, nodeId)
  }

  function setWidgetValue(
    client: OutsideClient,
    nodeId: NodeId,
    widgetName: string,
    value: unknown,
  ) {
    const canvas = openCanvas()
    const node = canvas?.graph?.getNodeById(nodeId)
    const widget = node?.widgets?.find((w) => w.name === widgetName)
    if (!canvas || !node || !widget) return
    widget.value = value as typeof widget.value
    mark(canvas, client, nodeId)
  }

  /** Marks the node the link goes into. */
  function connect(
    client: OutsideClient,
    fromNodeId: NodeId,
    fromSlot: number,
    toNodeId: NodeId,
    toSlot: number,
  ) {
    const canvas = openCanvas()
    const from = canvas?.graph?.getNodeById(fromNodeId)
    const to = canvas?.graph?.getNodeById(toNodeId)
    if (!canvas || !from || !to) return
    from.connect(fromSlot, to, toSlot)
    mark(canvas, client, toNodeId)
  }

  return { addNode, moveNode, setWidgetValue, connect }
}
