import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { usePreferredReducedMotion, useTimeoutFn } from '@vueuse/core'
import { computed, shallowRef, watch } from 'vue'

import { visibleCanvasViewport } from '@/composables/canvas/visibleCanvasViewport'
import { onCanvasFrame } from '@/lib/litegraph/src/canvas/canvasFrame'
import type {
  LGraph,
  LGraphCanvas,
  LGraphNode,
} from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type { AgentEdit } from '@/stores/agentEditHighlightStore'
import { useAgentEditHighlightStore } from '@/stores/agentEditHighlightStore'

import type { EdgeSide, ScreenRect } from './agentEditGeometry'
import {
  aboveObstacles,
  insideChrome,
  isInView,
  pinToEdge,
  toScreenRect,
} from './agentEditGeometry'
import { editedNodeInGraph } from './editedNodeInGraph'

const VIEW_SETTLE_MS = 150
const CHROME_MAX_AGE_MS = 250
const HALF_POINTER = { width: 130, height: 24 }
const OBSTACLES = [
  '[data-testid="minimap-container"]',
  '[data-testid="agent-graph-activity-bar"]',
  '[data-testid="agent-graph-added-toast"]',
].join()

interface EditedNode {
  nodeId: NodeId
  edits: readonly AgentEdit[]
}

interface HighlightView {
  ring: { agent: AgentEdit['agent']; rect: ScreenRect; scale: number } | null
  pointer: {
    agent: AgentEdit['agent']
    target: EditedNode
    nodeTitle: string
    count: number
    side: EdgeSide
    x: number
    y: number
  } | null
}

function obstaclesOver({ canvas }: LGraphCanvas): ScreenRect[] {
  const origin = canvas.getBoundingClientRect()
  return [...document.querySelectorAll(OBSTACLES)].map((element) => {
    const { left, top, width, height } = element.getBoundingClientRect()
    return { x: left - origin.left, y: top - origin.top, width, height }
  })
}

interface CanvasChrome {
  measuredAt: number
  visible: ScreenRect
  obstacles: readonly ScreenRect[]
}

const NOTHING_SHOWN: HighlightView = { ring: null, pointer: null }

function unseenNodesIn(
  graph: LGraph,
  unseen: readonly AgentEdit[],
): EditedNode[] {
  const byNode = new Map<NodeId, AgentEdit[]>()
  for (const edit of unseen) {
    const nodeId = editedNodeInGraph(graph, edit)
    if (nodeId === null) continue
    const edits = byNode.get(nodeId) ?? []
    byNode.delete(nodeId)
    byNode.set(nodeId, [...edits, edit])
  }
  return [...byNode].map(([nodeId, edits]) => ({ nodeId, edits }))
}

function drawnNode(graph: LGraph, nodeId: NodeId): LGraphNode | null {
  const node = graph.getNodeById(nodeId)
  return node && node.boundingRect[2] > 0 ? node : null
}

export function useAgentEditHighlight() {
  const canvasStore = useCanvasStore()
  const settingStore = useSettingStore()
  const store = useAgentEditHighlightStore()
  const motionPreference = usePreferredReducedMotion()

  const view = shallowRef<HighlightView>(NOTHING_SHOWN)
  const highlighted = computed(() => {
    const graph = canvasStore.currentGraph
    const edit = store.current
    if (!graph || !edit) return null
    const nodeId = editedNodeInGraph(graph, edit)
    return nodeId === null ? null : { nodeId, agent: edit.agent }
  })
  const unseenNodes = computed(() => {
    const graph = canvasStore.currentGraph
    return graph ? unseenNodesIn(graph, store.unseen) : []
  })

  let chrome: CanvasChrome | null = null
  let lastCamera = ''
  const viewSettling = useTimeoutFn(
    () => {
      chrome = null
      refresh()
    },
    VIEW_SETTLE_MS,
    { immediate: false },
  )

  function currentChrome(canvas: LGraphCanvas): CanvasChrome {
    const now = performance.now()
    if (!chrome || now - chrome.measuredAt > CHROME_MAX_AGE_MS)
      chrome = {
        measuredAt: now,
        visible: insideChrome(visibleCanvasViewport(canvas)),
        obstacles: obstaclesOver(canvas),
      }
    return chrome
  }

  function trackCamera({ ds }: LGraphCanvas): void {
    const camera = [...ds.offset, ds.scale].join()
    if (camera === lastCamera) return
    lastCamera = camera
    viewSettling.start()
  }

  function refresh(): void {
    const canvas = canvasStore.canvas
    const graph = canvasStore.currentGraph
    if (
      !canvas ||
      !graph ||
      canvas.graph !== graph ||
      (!highlighted.value && unseenNodes.value.length === 0)
    ) {
      view.value = NOTHING_SHOWN
      return
    }
    trackCamera(canvas)
    view.value = {
      ring: ringFor(canvas, graph),
      pointer: pointerFor(canvas, graph),
    }
  }

  function ringFor(canvas: LGraphCanvas, graph: LGraph): HighlightView['ring'] {
    const target = highlighted.value
    const node = target && drawnNode(graph, target.nodeId)
    if (!node) return null
    return {
      agent: target.agent,
      rect: toScreenRect(canvas.ds, node.boundingRect),
      scale: canvas.ds.scale,
    }
  }

  function pointerFor(
    canvas: LGraphCanvas,
    graph: LGraph,
  ): HighlightView['pointer'] {
    if (unseenNodes.value.length === 0) return null
    const { visible, obstacles } = currentChrome(canvas)
    const nodes = unseenNodes.value.flatMap(({ nodeId, edits }) => {
      const node = drawnNode(graph, nodeId)
      if (!node) return []
      const rect = toScreenRect(canvas.ds, node.boundingRect)
      return [{ node, nodeId, edits, rect, inView: isInView(rect, visible) }]
    })
    if (!viewSettling.isPending.value)
      store.markSeen(
        nodes.filter(({ inView }) => inView).flatMap(({ edits }) => edits),
      )

    const offScreen = nodes.filter(({ inView }) => !inView)
    const latest = offScreen.at(-1)
    const agent = latest?.edits.at(-1)?.agent
    if (!latest || !agent) return null
    return {
      agent,
      target: { nodeId: latest.nodeId, edits: latest.edits },
      nodeTitle: latest.node.title,
      count: offScreen.length,
      ...aboveObstacles(
        pinToEdge(visible, latest.rect, HALF_POINTER),
        HALF_POINTER,
        obstacles,
      ),
    }
  }

  function goToPointedNode(): void {
    const canvas = canvasStore.canvas
    const target = view.value.pointer?.target
    const node = target && canvas?.graph?.getNodeById(target.nodeId)
    const edit = target?.edits.at(-1)
    if (!canvas || !node || !edit) return

    store.markSeen(target.edits)
    store.highlight(edit)
    const framing = { zoom: 0, viewport: visibleCanvasViewport(canvas) }
    if (
      motionPreference.value === 'reduce' ||
      settingStore.get('Comfy.Appearance.DisableAnimations')
    ) {
      canvas.ds.fitToBounds(node.boundingRect, framing)
      canvas.setDirty(true, true)
    } else {
      canvas.animateToBounds(node.boundingRect, framing)
    }
  }

  watch(
    () => canvasStore.canvas,
    (canvas, _, onCleanup) => {
      if (canvas) onCleanup(onCanvasFrame(canvas, 'present', refresh))
    },
    { immediate: true },
  )
  watch(
    [highlighted, unseenNodes],
    () => {
      viewSettling.start()
      refresh()
    },
    { immediate: true },
  )

  return { view, goToPointedNode }
}
