import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { ReadOnlyRect } from '@comfyorg/shared-frontend-utils/geometry'
import { usePreferredReducedMotion, useTimeoutFn } from '@vueuse/core'
import { computed, shallowRef, watch } from 'vue'

import { useFocusNode } from '@/composables/canvas/useFocusNode'
import { visibleCanvasViewport } from '@/composables/canvas/visibleCanvasViewport'
import { onCanvasFrame } from '@/lib/litegraph/src/canvas/canvasFrame'
import type { LGraph, LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { unionBox } from '@/lib/litegraph/src/utils/arrange'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type { AgentEditRun } from '@/stores/agentHighlightStore'
import { useAgentHighlightStore } from '@/stores/agentHighlightStore'
import { findLast } from '@/utils/arrayUtil'

import type { ScreenRect } from './agentEditGeometry'
import {
  framingFor,
  insideChrome,
  isInView,
  toScreenRect,
} from './agentEditGeometry'
import { editedNode, editedNodesInGraph } from './editedNodeInGraph'

const VIEW_SETTLE_MS = 150
const CHROME_MAX_AGE_MS = 250

type EditPlace = 'inView' | 'offScreen' | 'outsideSubgraph'

interface LocatedEdit {
  nodeId: NodeId | null
  place: EditPlace
  rect: ScreenRect | null
}

interface HighlightView {
  highlight: {
    agent: AgentEditRun['agent']
    scale: number
    outlines: { nodeId: NodeId; rect: ScreenRect; hasBadge: boolean }[]
  } | null
  banner: {
    agent: AgentEditRun['agent']
    phase: AgentEditRun['phase']
    place: EditPlace
    count: number
  } | null
}

const NOTHING_SHOWN: HighlightView = { highlight: null, banner: null }

export function useAgentHighlight() {
  const canvasStore = useCanvasStore()
  const settingStore = useSettingStore()
  const store = useAgentHighlightStore()
  const { openGraphOf } = useFocusNode()
  const motionPreference = usePreferredReducedMotion()

  const view = shallowRef<HighlightView>(NOTHING_SHOWN)
  const shownRun = computed(() => {
    const { run, isFollowing } = store
    const rootGraphId = canvasStore.currentGraph?.rootGraph.id
    return isFollowing && run?.rootGraphId === rootGraphId ? run : null
  })

  let chrome: { measuredAt: number; visible: ScreenRect } | null = null
  let lastCamera = ''
  const viewSettling = useTimeoutFn(
    () => {
      chrome = null
      refresh()
    },
    VIEW_SETTLE_MS,
    { immediate: false },
  )

  function visibleArea(canvas: LGraphCanvas): ScreenRect {
    const now = performance.now()
    if (!chrome || now - chrome.measuredAt > CHROME_MAX_AGE_MS)
      chrome = {
        measuredAt: now,
        visible: insideChrome(visibleCanvasViewport(canvas)),
      }
    return chrome.visible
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
    const run = shownRun.value
    if (!canvas || !graph || !run || canvas.graph !== graph) {
      view.value = NOTHING_SHOWN
      return
    }
    trackCamera(canvas)
    view.value =
      run.phase === 'finished'
        ? { highlight: null, banner: finishedBanner(graph, run) }
        : workingView(canvas, graph, run)
  }

  function finishedBanner(
    graph: LGraph,
    run: AgentEditRun,
  ): HighlightView['banner'] {
    const count = editedNodes(graph, run.nodes).length
    const { agent, phase } = run
    return count > 0 ? { agent, phase, place: 'inView', count } : null
  }

  function workingView(
    canvas: LGraphCanvas,
    graph: LGraph,
    run: AgentEditRun,
  ): HighlightView {
    const { agent, phase } = run
    const edits = locateLatest(canvas, graph, run)
    const isAnyInView = edits.some(({ place }) => place === 'inView')
    const place = isAnyInView ? 'inView' : (edits.at(-1)?.place ?? 'inView')
    if (place !== 'inView' && !viewSettling.isPending.value) store.showBanner()

    const badged = findLast(
      edits,
      ({ place, rect }) => place === 'inView' && rect,
    )
    const outlines = edits.flatMap(({ nodeId, rect }) =>
      nodeId !== null && rect
        ? { nodeId, rect, hasBadge: nodeId === badged?.nodeId }
        : [],
    )
    return {
      highlight:
        outlines.length > 0
          ? { agent, scale: canvas.ds.scale, outlines }
          : null,
      banner: store.run?.showsBanner
        ? { agent, phase, place, count: editedNodes(graph, run.nodes).length }
        : null,
    }
  }

  /** Where the latest update shows in `graph`, one entry per node drawn there, the last edit last. */
  function locateLatest(
    canvas: LGraphCanvas,
    graph: LGraph,
    { latestNodes }: AgentEditRun,
  ): LocatedEdit[] {
    const present = latestNodes.filter((node) => editedNode(graph, node))
    const located = new Map<NodeId | null, LocatedEdit>()
    for (const nodeId of editedNodesInGraph(graph, present)) {
      located.delete(nodeId)
      located.set(nodeId, locate(canvas, graph, nodeId))
    }
    return [...located.values()]
  }

  function locate(
    canvas: LGraphCanvas,
    graph: LGraph,
    nodeId: NodeId | null,
  ): LocatedEdit {
    if (nodeId === null) return { nodeId, place: 'outsideSubgraph', rect: null }
    const node = graph.getNodeById(nodeId)
    const isDrawn = node && node.boundingRect[2] > 0
    if (!isDrawn) return { nodeId, place: 'inView', rect: null }
    const rect = toScreenRect(canvas.ds, node.boundingRect)
    const place = isInView(rect, visibleArea(canvas)) ? 'inView' : 'offScreen'
    return { nodeId, place, rect }
  }

  async function goToEdits(): Promise<void> {
    const graph = canvasStore.currentGraph
    const run = shownRun.value
    if (!graph || !run) return
    const nodes = editedNodes(
      graph,
      run.phase === 'finished' ? run.nodes : run.latestNodes,
    )
    const latest = nodes.at(-1)
    const canvas = latest && (await openGraphOf(latest))
    if (!canvas) return

    const box = unionBox(nodes.filter((node) => node.graph === canvas.graph))
    if (box) frame(canvas, [box.x, box.y, box.width, box.height])
  }

  function frame(canvas: LGraphCanvas, target: ReadOnlyRect): void {
    const { bounds, ...framing } = framingFor(
      target,
      visibleCanvasViewport(canvas),
    )
    if (
      motionPreference.value === 'reduce' ||
      settingStore.get('Comfy.Appearance.DisableAnimations')
    ) {
      canvas.ds.fitToBounds(bounds, framing)
      canvas.setDirty(true, true)
    } else {
      canvas.animateToBounds(bounds, framing)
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
    [shownRun, () => canvasStore.currentGraph],
    () => {
      viewSettling.start()
      refresh()
    },
    { immediate: true },
  )

  return { view, goToEdits, dismiss: store.dismiss }
}

function editedNodes(graph: LGraph, nodes: AgentEditRun['nodes']) {
  return nodes.flatMap((node) => editedNode(graph, node) ?? [])
}
