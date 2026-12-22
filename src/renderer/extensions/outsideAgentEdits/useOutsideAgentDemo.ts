import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { shallowRef } from 'vue'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

import type { OutsideClient } from './outsideAgentClients'
import { resolveOutsideClient } from './outsideAgentClients'
import { visibleScreenRect } from './outsideAgentEditGeometry'
import { useOutsideAgentEditStore } from './outsideAgentEditStore'
import { useOutsideAgentEditApplier } from './useOutsideAgentEditApplier'

/** Prototype only: `?outsideAgentDemo` turns on the fake outside client. */
export const isOutsideAgentDemoEnabled = () =>
  new URLSearchParams(window.location.search).has('outsideAgentDemo')

/** `clientInfo.name` each demo client sends, by `?outsideAgentDemo=<key>`. */
const DEMO_CLIENT_NAMES: Record<string, string> = {
  claudecode: 'claude-code',
  claude: 'claude-ai',
  codex: 'codex-mcp-client',
  cursor: 'cursor-vscode',
  chatgpt: 'openai-mcp',
}

/** Read once at load: the app rewrites the URL after boot. */
const demoClientKey =
  new URLSearchParams(window.location.search).get('outsideAgentDemo') ?? ''

/** Any other value (e.g. `?outsideAgentDemo=Zed`) plays as an unknown client. */
export function demoClient(key = demoClientKey): OutsideClient {
  const name = DEMO_CLIENT_NAMES[key.toLowerCase()] ?? (key || 'claude-code')
  return resolveOutsideClient({ name })
}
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
  const client = shallowRef(demoClient())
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
        const node = applier.addNode(client.value, 'ImageScaleBy', [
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
        applier.moveNode(client.value, vaeLoader.id, [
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
          client.value,
          sampler.id,
          'steps',
          Number(steps.value) + 4,
        )
        return
      }
      case 'link': {
        if (!decode || scaleNodeId === null) return
        applier.connect(client.value, decode.id, 0, scaleNodeId, 0)
        return
      }
      case 'offscreen': {
        // Two nodes far past the right edge of what the person can see.
        const view = visibleScreenRect(canvas)
        const { offset, scale } = canvas.ds
        const x = (view.x + view.width) / scale - offset[0] + 500
        const y = (view.y + view.height / 2) / scale - offset[1]
        const sources: Array<NodeId | undefined> = [
          scaleNodeId ?? undefined,
          decode?.id,
        ]
        for (const [i, source] of sources.entries()) {
          const node = applier.addNode(client.value, 'PreviewImage', [
            x,
            y + i * 1400,
          ])
          if (!node) continue
          undo.added.push(node.id)
          if (source !== undefined)
            applier.connect(client.value, source, 0, node.id, 0)
          if (i === 0)
            await new Promise((resolve) => setTimeout(resolve, STEP_GAP_MS))
        }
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

  /** Switches the demo client, e.g. `setClient('codex')`. */
  function setClient(key: string) {
    client.value = demoClient(key)
  }

  return { play, reset, runStep, setClient, playing, lastStep, client }
}
