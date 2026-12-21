import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { shallowRef } from 'vue'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

import { visibleScreenRect } from './outsideAgentEditGeometry'
import { useOutsideAgentEditStore } from './outsideAgentEditStore'
import { useOutsideAgentEditApplier } from './useOutsideAgentEditApplier'

/** Prototype only: `?outsideAgentDemo` turns on the fake outside client. */
export const isOutsideAgentDemoEnabled = () =>
  new URLSearchParams(window.location.search).has('outsideAgentDemo')

const CLIENT_NAME = 'Claude Code'
const STEP_GAP_MS = 1800

export type DemoStep = 'add' | 'move' | 'widget' | 'link' | 'offscreen'
export const DEMO_STEPS: DemoStep[] = [
  'add',
  'move',
  'widget',
  'link',
  'offscreen',
]

interface Undo {
  added: NodeId[]
  moved: Array<{ nodeId: NodeId; pos: [number, number] }>
  widgets: Array<{ nodeId: NodeId; name: string; value: unknown }>
}

/**
 * A scripted stand-in for an MCP client editing the open workflow. Built for
 * the default text-to-image workflow; steps that find nothing to edit skip.
 */
export function useOutsideAgentDemo() {
  const canvasStore = useCanvasStore()
  const editStore = useOutsideAgentEditStore()
  const applier = useOutsideAgentEditApplier()
  const playing = shallowRef(false)
  const lastStep = shallowRef<DemoStep | null>(null)
  let undo: Undo = { added: [], moved: [], widgets: [] }
  let scaleNodeId: NodeId | null = null

  const graph = () => canvasStore.canvas?.graph
  const byType = (type: string): LGraphNode | undefined =>
    graph()?._nodes.find((node) => node.type === type)

  async function runStep(step: DemoStep) {
    const canvas = canvasStore.canvas
    if (!canvas?.graph) return
    lastStep.value = step
    const decode = byType('VAEDecode')
    switch (step) {
      case 'add': {
        if (!decode) return
        const node = applier.addNode(CLIENT_NAME, 'ImageScaleBy', [
          decode.pos[0],
          decode.pos[1] + 200,
        ])
        if (node) {
          undo.added.push(node.id)
          scaleNodeId = node.id
        }
        return
      }
      case 'move': {
        const vaeLoader = byType('VAELoader')
        if (!vaeLoader || !decode) return
        undo.moved.push({
          nodeId: vaeLoader.id,
          pos: [vaeLoader.pos[0], vaeLoader.pos[1]],
        })
        await applier.moveNode(CLIENT_NAME, vaeLoader.id, [
          decode.pos[0],
          decode.pos[1] - 240,
        ])
        return
      }
      case 'widget': {
        const sampler = byType('KSampler')
        const steps = sampler?.widgets?.find((w) => w.name === 'steps')
        if (!sampler || !steps) return
        undo.widgets.push({
          nodeId: sampler.id,
          name: 'steps',
          value: steps.value,
        })
        applier.setWidgetValue(
          CLIENT_NAME,
          sampler.id,
          'steps',
          Number(steps.value) + 4,
        )
        return
      }
      case 'link': {
        if (!decode || scaleNodeId === null) return
        await applier.connect(CLIENT_NAME, decode.id, 0, scaleNodeId, 0)
        return
      }
      case 'offscreen': {
        // Far past the right edge of what the person can see.
        const view = visibleScreenRect(canvas)
        const { offset, scale } = canvas.ds
        const x = (view.x + view.width) / scale - offset[0] + 500
        const y = (view.y + view.height / 2) / scale - offset[1]
        const node = applier.addNode(CLIENT_NAME, 'PreviewImage', [x, y])
        if (!node) return
        undo.added.push(node.id)
        if (scaleNodeId !== null)
          await applier.connect(CLIENT_NAME, scaleNodeId, 0, node.id, 0)
        return
      }
    }
  }

  async function play() {
    if (playing.value) return
    reset()
    playing.value = true
    try {
      for (const step of DEMO_STEPS) {
        await runStep(step)
        await new Promise((resolve) => setTimeout(resolve, STEP_GAP_MS))
      }
    } finally {
      playing.value = false
    }
  }

  function reset() {
    const g = graph()
    editStore.clear()
    if (!g) return
    for (const nodeId of undo.added) {
      const node = g.getNodeById(nodeId)
      if (node) g.remove(node)
    }
    for (const { nodeId, pos } of undo.moved) {
      const node = g.getNodeById(nodeId)
      if (node) node.pos = pos
    }
    for (const { nodeId, name, value } of undo.widgets) {
      const widget = g
        .getNodeById(nodeId)
        ?.widgets?.find((w) => w.name === name)
      if (widget) widget.value = value as typeof widget.value
    }
    undo = { added: [], moved: [], widgets: [] }
    scaleNodeId = null
    lastStep.value = null
    canvasStore.canvas?.setDirty(true, true)
  }

  return { play, reset, runStep, playing, lastStep }
}
