import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { usePreferredReducedMotion } from '@vueuse/core'

import type { LGraphCanvas, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

import { isNodeInView } from './outsideAgentEditGeometry'
import { useOutsideAgentEditStore } from './outsideAgentEditStore'

/** Glide for a node the client moved. Under the 300ms UI limit. */
export const MOVE_GLIDE_MS = 280
/** Time for a new link to draw in before it joins the graph. */
export const LINK_DRAW_MS = 280

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3

/**
 * Applies an outside client's edit to the open graph and marks it.
 *
 * Prototype stand-in for the follower that will receive edits from an MCP
 * client. The person's view is never moved by anything here.
 */
export function useOutsideAgentEditApplier() {
  const canvasStore = useCanvasStore()
  const settingStore = useSettingStore()
  const editStore = useOutsideAgentEditStore()
  const motionPreference = usePreferredReducedMotion()

  const reducedMotion = () =>
    motionPreference.value === 'reduce' ||
    !!settingStore.get('Comfy.Appearance.DisableAnimations')

  function openCanvas(): LGraphCanvas | null {
    const canvas = canvasStore.canvas
    return canvas?.graph ? canvas : null
  }

  function mark(
    canvas: LGraphCanvas,
    edit: Parameters<typeof editStore.markEdit>[0],
  ) {
    editStore.markEdit(edit, { offscreen: !isNodeInView(canvas, edit.nodeId) })
  }

  function addNode(
    clientName: string,
    type: string,
    pos: [number, number],
  ): LGraphNode | null {
    const canvas = openCanvas()
    const node = canvas && LiteGraph.createNode(type)
    if (!canvas || !node) return null
    node.pos = pos
    canvas.graph?.add(node)
    canvas.setDirty(true, true)
    mark(canvas, { kind: 'add', clientName, nodeId: node.id })
    return node
  }

  async function moveNode(
    clientName: string,
    nodeId: NodeId,
    to: [number, number],
  ) {
    const canvas = openCanvas()
    const node = canvas?.graph?.getNodeById(nodeId)
    if (!canvas || !node) return
    mark(canvas, { kind: 'move', clientName, nodeId })
    const from: [number, number] = [node.pos[0], node.pos[1]]
    if (reducedMotion()) {
      node.pos = to
      canvas.setDirty(true, true)
      return
    }
    // Prototype only: tweens the real position. A shipped version should
    // glide a visual transform and write the final position once.
    await new Promise<void>((resolve) => {
      const start = performance.now()
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / MOVE_GLIDE_MS)
        const k = easeOutCubic(t)
        node.pos = [
          from[0] + (to[0] - from[0]) * k,
          from[1] + (to[1] - from[1]) * k,
        ]
        canvas.setDirty(true, true)
        if (t < 1) requestAnimationFrame(step)
        else resolve()
      }
      requestAnimationFrame(step)
    })
  }

  function setWidgetValue(
    clientName: string,
    nodeId: NodeId,
    widgetName: string,
    value: unknown,
  ) {
    const canvas = openCanvas()
    const node = canvas?.graph?.getNodeById(nodeId)
    const widget = node?.widgets?.find((w) => w.name === widgetName)
    if (!canvas || !node || !widget) return
    widget.value = value as typeof widget.value
    canvas.setDirty(true, true)
    mark(canvas, { kind: 'widget', clientName, nodeId, widgetName })
  }

  async function connect(
    clientName: string,
    fromNodeId: NodeId,
    fromSlot: number,
    toNodeId: NodeId,
    toSlot: number,
  ) {
    const canvas = openCanvas()
    const from = canvas?.graph?.getNodeById(fromNodeId)
    const to = canvas?.graph?.getNodeById(toNodeId)
    if (!canvas || !from || !to) return
    mark(canvas, {
      kind: 'link',
      clientName,
      nodeId: toNodeId,
      link: { fromNodeId, fromSlot, toNodeId, toSlot },
    })
    // The overlay draws the link in; the real link lands when it arrives.
    if (!reducedMotion())
      await new Promise((resolve) => setTimeout(resolve, LINK_DRAW_MS))
    from.connect(fromSlot, to, toSlot)
    canvas.setDirty(true, true)
  }

  return { addNode, moveNode, setWidgetValue, connect, reducedMotion }
}
