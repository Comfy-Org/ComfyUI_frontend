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

import type { ScreenRect } from './agentEditGeometry'
import {
  framingFor,
  insideChrome,
  isInView,
  toScreenRect,
} from './agentEditGeometry'
import { editedNode, editedNodeInGraph } from './editedNodeInGraph'

const VIEW_SETTLE_MS = 150
const CHROME_MAX_AGE_MS = 250

type EditPlace = 'inView' | 'offScreen' | 'outsideSubgraph'

interface HighlightView {
  outline: {
    agent: AgentEditRun['agent']
    rect: ScreenRect
    scale: number
  } | null
  banner: {
    agent: AgentEditRun['agent']
    phase: AgentEditRun['phase']
    place: EditPlace
    count: number
  } | null
}

const NOTHING_SHOWN: HighlightView = { outline: null, banner: null }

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
        ? { outline: null, banner: finishedBanner(graph, run) }
        : workingView(canvas, graph, run)
  }

  function finishedBanner(
    graph: LGraph,
    run: AgentEditRun,
  ): HighlightView['banner'] {
    const count = editedNodes(graph, run).length
    const { agent, phase } = run
    return count > 0 ? { agent, phase, place: 'inView', count } : null
  }

  function workingView(
    canvas: LGraphCanvas,
    graph: LGraph,
    run: AgentEditRun,
  ): HighlightView {
    const { agent, phase } = run
    const { place, rect } = locateLatest(canvas, graph, run)
    if (place !== 'inView' && !viewSettling.isPending.value) store.showBanner()
    return {
      outline: rect && { agent, rect, scale: canvas.ds.scale },
      banner: store.run?.showsBanner
        ? { agent, phase, place, count: editedNodes(graph, run).length }
        : null,
    }
  }

  function locateLatest(
    canvas: LGraphCanvas,
    graph: LGraph,
    { nodes }: AgentEditRun,
  ): { place: EditPlace; rect: ScreenRect | null } {
    const latest = nodes.at(-1)
    if (!latest || !editedNode(graph, latest))
      return { place: 'inView', rect: null }
    const nodeId = editedNodeInGraph(graph, latest)
    if (nodeId === null) return { place: 'outsideSubgraph', rect: null }
    const node = graph.getNodeById(nodeId)
    const isDrawn = node && node.boundingRect[2] > 0
    if (!isDrawn) return { place: 'inView', rect: null }
    const rect = toScreenRect(canvas.ds, node.boundingRect)
    const place = isInView(rect, visibleArea(canvas)) ? 'inView' : 'offScreen'
    return { place, rect }
  }

  async function goToEdits(): Promise<void> {
    const graph = canvasStore.currentGraph
    const run = shownRun.value
    if (!graph || !run) return
    const nodes = editedNodes(graph, run)
    const latest = nodes.at(-1)
    const canvas = latest && (await openGraphOf(latest))
    if (!canvas) return

    const targets =
      run.phase === 'finished'
        ? nodes.filter((node) => node.graph === canvas.graph)
        : [latest]
    const box = unionBox(targets)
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

function editedNodes(graph: LGraph, { nodes }: AgentEditRun) {
  return nodes.flatMap((node) => editedNode(graph, node) ?? [])
}
