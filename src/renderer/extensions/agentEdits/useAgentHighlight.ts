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

import type { CursorView } from './agentCursorTrip'
import { createAgentCursor } from './agentCursorTrip'
import type { ScreenRect } from './agentEditGeometry'
import {
  areasAround,
  framingFor,
  insideChrome,
  isInView,
  toScreenRect,
} from './agentEditGeometry'
import { editedNode, editedNodesInGraph } from './editedNodeInGraph'

const VIEW_SETTLE_MS = 150
const CHROME_MAX_AGE_MS = 250
const BANNER_LINGER_MS = 1000

type OutOfSight = 'offScreen' | 'outsideSubgraph'
type EditPlace = 'inView' | OutOfSight

interface LocatedEdit {
  nodeId: NodeId | null
  place: EditPlace
  rect: ScreenRect | null
}

interface DrawnEdit extends LocatedEdit {
  nodeId: NodeId
  rect: ScreenRect
}

export interface EditsBanner {
  agent: AgentEditRun['agent']
  status: OutOfSight | 'finished'
  count: number
}

interface HighlightView {
  highlight: {
    agent: AgentEditRun['agent']
    scale: number
    outlines: DrawnEdit[]
    cursor: CursorView | null
    /** The parts of the canvas where the cursor is not covered. */
    openAreas: ScreenRect[]
  } | null
  banner: EditsBanner | null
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

  let chrome: {
    measuredAt: number
    canvasArea: ScreenRect
    visible: ScreenRect
    openAreas: ScreenRect[]
  } | null = null
  let lastCamera = ''
  let outOfSight: OutOfSight | null = null
  const cursor = createAgentCursor()
  const viewSettling = useTimeoutFn(
    () => {
      chrome = null
      refresh()
    },
    VIEW_SETTLE_MS,
    { immediate: false },
  )

  const bannerEnding = useTimeoutFn(
    () => {
      outOfSight = null
      refresh()
    },
    BANNER_LINGER_MS,
    { immediate: false },
  )

  function clearOutOfSight(): void {
    bannerEnding.stop()
    outOfSight = null
  }

  /** Notes that the edits are out of sight once the view is still, and forgets it a while after they are back. */
  function trackOutOfSight(place: EditPlace): void {
    if (place === 'inView') {
      if (outOfSight && !bannerEnding.isPending.value) bannerEnding.start()
      return
    }
    bannerEnding.stop()
    if (!viewSettling.isPending.value) outOfSight = place
  }

  function measureChrome(canvas: LGraphCanvas) {
    const now = performance.now()
    if (chrome && now - chrome.measuredAt <= CHROME_MAX_AGE_MS) return chrome
    const viewport = uncoveredViewport(canvas)
    const [x, y, width, height] = viewport
    const visible = insideChrome(viewport)
    const openAreas = areasAround(visible, minimapRect(canvas))
    chrome = {
      measuredAt: now,
      canvasArea: { x, y, width, height },
      visible,
      openAreas,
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
    const run = shownRun.value
    if (!canvas || !graph || !run || canvas.graph !== graph) {
      cursor.clear()
      clearOutOfSight()
      view.value = NOTHING_SHOWN
      return
    }
    trackCamera(canvas)
    if (run.phase === 'finished') {
      clearOutOfSight()
      view.value = { highlight: null, banner: finishedBanner(graph, run) }
      return
    }
    view.value = workingView(canvas, graph, run)
  }

  function finishedBanner(
    graph: LGraph,
    { agent, nodes }: AgentEditRun,
  ): EditsBanner | null {
    const count = editedNodes(graph, nodes).length
    return count > 0 ? { agent, status: 'finished', count } : null
  }

  function workingView(
    canvas: LGraphCanvas,
    graph: LGraph,
    run: AgentEditRun,
  ): HighlightView {
    const edits = locateLatest(canvas, graph, run)
    trackOutOfSight(overallPlace(edits))
    const count = editedNodes(graph, run.nodes).length
    return {
      highlight: workingHighlight(canvas, graph, run, edits),
      banner: outOfSight && {
        agent: run.agent,
        status: outOfSight,
        count,
      },
    }
  }

  function workingHighlight(
    canvas: LGraphCanvas,
    graph: LGraph,
    run: AgentEditRun,
    edits: LocatedEdit[],
  ): HighlightView['highlight'] {
    const outlines = edits.filter(isDrawn)
    const nodes = outlines.filter(({ place }) => place === 'inView')
    const { canvasArea, openAreas } = measureChrome(canvas)
    const cursorView = cursor.advance({
      now: performance.now(),
      graph,
      camera: canvas.ds,
      update: run.latestNodes,
      nodes,
      awayNode: nodes.length === 0 ? (outlines.at(-1)?.rect ?? null) : null,
      canvasArea,
      isWaitingForDraw: edits.some(isWaitingForDraw),
      isViewMoving: viewSettling.isPending.value,
      animates: animates(),
    })
    if (outlines.length === 0 && !cursorView?.tip) return null
    return {
      agent: run.agent,
      scale: canvas.ds.scale,
      outlines,
      cursor: cursorView,
      openAreas,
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
    if (!node || node.boundingRect[2] <= 0)
      return { nodeId, place: 'inView', rect: null }
    const rect = toScreenRect(canvas.ds, node.boundingRect)
    const place = isInView(rect, measureChrome(canvas).visible)
      ? 'inView'
      : 'offScreen'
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
    if (animates()) {
      canvas.animateToBounds(bounds, framing)
    } else {
      canvas.ds.fitToBounds(bounds, framing)
      canvas.setDirty(true, true)
    }
  }

  function animates(): boolean {
    return (
      motionPreference.value !== 'reduce' &&
      !settingStore.get('Comfy.Appearance.DisableAnimations')
    )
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

  return {
    view,
    hasRun: computed(() => shownRun.value !== null),
    animates,
    goToEdits,
    dismiss: store.dismiss,
  }
}

/** The visible viewport without the parts under the icon sidebar or the bottom panel. */
function uncoveredViewport(canvas: LGraphCanvas): ReadOnlyRect {
  const viewport = visibleCanvasViewport(canvas)
  const panel = document
    .querySelector('.graph-canvas-panel')
    ?.getBoundingClientRect()
  if (!panel?.width) return viewport

  const [x, y, width, height] = viewport
  const element = canvas.canvas.getBoundingClientRect()
  const left = Math.max(x, panel.left - element.left)
  const right = Math.min(x + width, panel.right - element.left)
  const bottom = Math.min(y + height, panel.bottom - element.top)
  return [left, y, Math.max(0, right - left), Math.max(0, bottom - y)]
}

function minimapRect(canvas: LGraphCanvas): ScreenRect | null {
  const minimap = document
    .querySelector('[data-testid="minimap-container"]')
    ?.getBoundingClientRect()
  if (!minimap?.width) return null
  const element = canvas.canvas.getBoundingClientRect()
  return {
    x: minimap.x - element.x,
    y: minimap.y - element.y,
    width: minimap.width,
    height: minimap.height,
  }
}

function isDrawn(edit: LocatedEdit): edit is DrawnEdit {
  return edit.nodeId !== null && edit.rect !== null
}

function isWaitingForDraw(edit: LocatedEdit): boolean {
  return edit.place === 'inView' && !isDrawn(edit)
}

function overallPlace(edits: LocatedEdit[]): EditPlace {
  const isAnyInView = edits.some(({ place }) => place === 'inView')
  return isAnyInView ? 'inView' : (edits.at(-1)?.place ?? 'inView')
}

function editedNodes(graph: LGraph, nodes: AgentEditRun['nodes']) {
  return nodes.flatMap((node) => editedNode(graph, node) ?? [])
}
