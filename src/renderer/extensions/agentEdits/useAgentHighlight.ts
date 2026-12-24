import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { ReadOnlyRect } from '@comfyorg/shared-frontend-utils/geometry'
import { usePreferredReducedMotion, useTimeoutFn } from '@vueuse/core'
import { isEqual } from 'es-toolkit'
import { computed, shallowRef, watch } from 'vue'

import { useFocusNode } from '@/composables/canvas/useFocusNode'
import { visibleCanvasViewport } from '@/composables/canvas/visibleCanvasViewport'
import { onCanvasFrame } from '@/lib/litegraph/src/canvas/canvasFrame'
import type {
  LGraph,
  LGraphCanvas,
  LGraphNode,
} from '@/lib/litegraph/src/litegraph'
import { nodeBox } from '@/lib/litegraph/src/utils/arrange'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type { AgentEditRun } from '@/stores/agentHighlightStore'
import { useAgentHighlightStore } from '@/stores/agentHighlightStore'
import { computeUnionBounds } from '@/utils/mathUtil'

import type { CursorNode, CursorView } from './agentCursorTrip'
import { createAgentCursor } from './agentCursorTrip'
import type { Point, ScreenRect } from './agentEditGeometry'
import {
  areasAround,
  framingFor,
  insideChrome,
  isInView,
  isOutlineVisible,
  seatOn,
  toScreenPoint,
  toScreenRect,
} from './agentEditGeometry'
import { editedNode, editedNodesInGraph } from './editedNodeInGraph'

const VIEW_SETTLE_MS = 150
const CHROME_MAX_AGE_MS = 250
const BANNER_LINGER_MS = 1000
const BANNER_DELAY_AFTER_USER_PANS_MS = 500
const MAX_OUTLINE_STRETCH = 1.25

type OutOfSight = 'offScreen' | 'outsideSubgraph'
type EditPlace = 'inView' | OutOfSight

interface LocatedEdit {
  nodeId: NodeId | null
  place: EditPlace
  bounds: ReadOnlyRect | null
  rect: ScreenRect | null
}

interface DrawnEdit extends LocatedEdit {
  nodeId: NodeId
  bounds: ReadOnlyRect
  rect: ScreenRect
}

export interface NodeOutline {
  nodeId: NodeId
  bounds: ReadOnlyRect
}

export interface EditsBanner {
  agent: AgentEditRun['agent']
  status: OutOfSight | 'finished'
  count: number
  removedCount: number
}

interface HighlightView {
  workflowId: string | null
  endsWithFade: boolean
  highlight: {
    agent: AgentEditRun['agent']
    origin: Point
    outlines: NodeOutline[]
    outlineScale: number
    outlineStretch: number
    cursor: CursorView | null
    openAreas: ScreenRect[]
  } | null
  banner: EditsBanner | null
}

const NOTHING_SHOWN: HighlightView = {
  workflowId: null,
  endsWithFade: false,
  highlight: null,
  banner: null,
}

export function useAgentHighlight() {
  const canvasStore = useCanvasStore()
  const settingStore = useSettingStore()
  const store = useAgentHighlightStore()
  const { openGraphOf } = useFocusNode()
  const motionPreference = usePreferredReducedMotion()

  const view = shallowRef<HighlightView>(NOTHING_SHOWN)
  const shownRun = computed(() => {
    const rootGraph = canvasStore.currentGraph?.rootGraph
    return rootGraph ? store.runIn(toRootGraphId(rootGraph.id)) : null
  })

  let chrome: {
    measuredAt: number
    uncoveredCanvas: ScreenRect
    visible: ScreenRect
    openAreas: ScreenRect[]
  } | null = null
  let lastCamera = ''
  let lastTurnKey: string | null = null
  let outOfSight: OutOfSight | null = null
  let outlineScale = 0
  let latestUpdateSeen: AgentEditRun['latestNodes'] | null = null
  const cursor = createAgentCursor()
  let isSwitchingGraph = false
  let isPanDelayOver = false
  const viewSettling = useTimeoutFn(
    () => {
      chrome = null
      refreshIfChanged()
      isSwitchingGraph = viewSettling.isPending.value
    },
    VIEW_SETTLE_MS,
    { immediate: false },
  )

  const bannerEnding = useTimeoutFn(
    () => {
      outOfSight = null
      refreshIfChanged()
    },
    BANNER_LINGER_MS,
    { immediate: false },
  )

  const bannerStarting = useTimeoutFn(
    () => {
      isPanDelayOver = true
      refreshIfChanged()
      isPanDelayOver = false
    },
    BANNER_DELAY_AFTER_USER_PANS_MS,
    { immediate: false },
  )

  function clearOutOfSight(): void {
    bannerStarting.stop()
    bannerEnding.stop()
    outOfSight = null
  }

  function forgetOtherTurn(): void {
    if (store.openTurnKey === lastTurnKey) return
    lastTurnKey = store.openTurnKey
    latestUpdateSeen = null
    cursor.clear()
    clearOutOfSight()
  }

  function endBanner(graph: LGraph, run: AgentEditRun): void {
    if (editedNodes(graph, run.nodes).length > 0) startOnce(bannerEnding)
    else clearOutOfSight()
  }

  function trackOutOfSight(
    edits: LocatedEdit[],
    graph: LGraph,
    run: AgentEditRun,
  ): void {
    const { latestNodes } = run
    const place = overallPlace(edits)
    if (place === 'inView') {
      if (edits.some(isDrawn)) latestUpdateSeen = latestNodes
      bannerStarting.stop()
      if (isSwitchingGraph) clearOutOfSight()
      else if (outOfSight) endBanner(graph, run)
      return
    }
    bannerEnding.stop()
    if (
      !outOfSight &&
      !isSwitchingGraph &&
      !isPanDelayOver &&
      place === 'offScreen' &&
      latestUpdateSeen === latestNodes
    ) {
      startOnce(bannerStarting)
      return
    }
    bannerStarting.stop()
    const isPlaceCertain =
      isPanDelayOver ||
      !viewSettling.isPending.value ||
      (isSwitchingGraph && place === 'outsideSubgraph')
    if (isPlaceCertain) outOfSight = place
  }

  function layOutOutlinesUnlessZooming(scale: number): void {
    const stretch = Math.max(scale / outlineScale, outlineScale / scale)
    if (!viewSettling.isPending.value || stretch > MAX_OUTLINE_STRETCH)
      outlineScale = scale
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
      uncoveredCanvas: { x, y, width, height },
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

  function refreshIfChanged(): void {
    const next = currentView()
    if (!isEqual(next, view.value)) view.value = next
  }

  function currentView(): HighlightView {
    const canvas = canvasStore.canvas
    const graph = canvasStore.currentGraph
    const run = shownRun.value
    const workflowId = graph?.rootGraph.id ?? null
    const isSameTurn = store.openTurnKey === lastTurnKey
    forgetOtherTurn()
    if (!run) latestUpdateSeen = null
    if (!canvas || !graph || !run || canvas.graph !== graph) {
      cursor.clear()
      clearOutOfSight()
      outlineScale = 0
      const isDismissed = !run && isSameTurn
      return {
        ...NOTHING_SHOWN,
        workflowId,
        endsWithFade: isDismissed && workflowId === view.value.workflowId,
      }
    }
    trackCamera(canvas)
    if (run.phase === 'finished') {
      clearOutOfSight()
      return {
        workflowId,
        endsWithFade: true,
        highlight: null,
        banner: finishedBanner(graph, run),
      }
    }
    return workingView(canvas, graph, run)
  }

  function finishedBanner(
    graph: LGraph,
    run: AgentEditRun,
  ): EditsBanner | null {
    const counts = countNodes(graph, run)
    return counts.count + counts.removedCount > 0
      ? { agent: run.agent, status: 'finished', ...counts }
      : null
  }

  function countNodes(graph: LGraph, { nodes, removedNodes }: AgentEditRun) {
    return {
      count: editedNodes(graph, nodes).length,
      removedCount: removedNodes.filter((node) => !editedNode(graph, node))
        .length,
    }
  }

  function workingView(
    canvas: LGraphCanvas,
    graph: LGraph,
    run: AgentEditRun,
  ): HighlightView {
    const edits = locateLatest(canvas, graph, run)
    trackOutOfSight(edits, graph, run)
    return {
      workflowId: graph.rootGraph.id,
      endsWithFade: false,
      highlight: workingHighlight(canvas, graph, run, edits),
      banner: outOfSight && {
        agent: run.agent,
        status: outOfSight,
        ...countNodes(graph, run),
      },
    }
  }

  function workingHighlight(
    canvas: LGraphCanvas,
    graph: LGraph,
    run: AgentEditRun,
    edits: LocatedEdit[],
  ): HighlightView['highlight'] {
    const drawn = edits.filter(isDrawn)
    const inView = drawn.filter(({ place }) => place === 'inView')
    const { uncoveredCanvas, openAreas } = measureChrome(canvas)
    const cursorView = cursor.advance({
      now: performance.now(),
      graph,
      camera: canvas.ds,
      update: run.latestNodes,
      nodes: inView.flatMap((edit) =>
        withSeatClearOfMinimap(edit, canvas, openAreas),
      ),
      awayNode: inView.length === 0 ? (drawn.at(-1)?.rect ?? null) : null,
      uncoveredCanvas,
      isWaitingForDraw: edits.some(isWaitingForDraw),
      isViewMoving: viewSettling.isPending.value,
      animates: animates(),
      motion: store.cursorMotion,
    })
    const outlines = shownOutlines(canvas, drawn, cursorView)
    if (outlines.length === 0 && !cursorView?.tip) return null
    layOutOutlinesUnlessZooming(canvas.ds.scale)
    return {
      agent: run.agent,
      origin: toScreenPoint(canvas.ds, { x: 0, y: 0 }),
      outlines,
      outlineScale,
      outlineStretch: canvas.ds.scale / outlineScale,
      cursor: cursorView,
      openAreas,
    }
  }

  function shownOutlines(
    canvas: LGraphCanvas,
    drawn: DrawnEdit[],
    cursorView: CursorView | null,
  ): NodeOutline[] {
    const [width, height] = canvas.ds.getViewportSize()
    const area = { x: 0, y: 0, width, height }
    const previous = new Map(
      view.value.highlight?.outlines.map((outline) => [
        outline.nodeId,
        outline,
      ]),
    )
    const kept = new Set(cursorView?.reached)
    if (viewSettling.isPending.value)
      previous.forEach((_, nodeId) => kept.add(nodeId))
    return drawn
      .filter(
        ({ nodeId, rect }) => kept.has(nodeId) || isOutlineVisible(rect, area),
      )
      .map(({ nodeId, bounds }) => {
        const outline = previous.get(nodeId)
        return outline && isEqual(outline.bounds, bounds)
          ? outline
          : { nodeId, bounds }
      })
  }

  function withSeatClearOfMinimap(
    { nodeId, rect }: DrawnEdit,
    canvas: LGraphCanvas,
    openAreas: ScreenRect[],
  ): CursorNode[] {
    const seat = seatOn(rect, canvas.ds.scale, openAreas, {
      hasCursor: cursor.isAt(nodeId),
    })
    return seat ? [{ nodeId, rect, seat }] : []
  }

  function locateLatest(
    canvas: LGraphCanvas,
    graph: LGraph,
    { latestNodes }: AgentEditRun,
  ): LocatedEdit[] {
    const present = latestNodes.filter((node) => editedNode(graph, node))
    const located = new Map<NodeId | null, LocatedEdit>()
    for (const nodeId of editedNodesInGraph(graph, present)) {
      if (nodeId === null && graph.isRootGraph) continue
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
    if (nodeId === null)
      return { nodeId, place: 'outsideSubgraph', bounds: null, rect: null }
    const node = graph.getNodeById(nodeId)
    if (!node || node.boundingRect[2] <= 0)
      return { nodeId, place: 'inView', bounds: null, rect: null }
    const rect = toScreenRect(canvas.ds, node.boundingRect)
    const { visible } = measureChrome(canvas)
    const place = isInView(rect, visible, {
      hasCursor: cursor.isAt(nodeId),
    })
      ? 'inView'
      : 'offScreen'
    const [x, y, width, height] = node.boundingRect
    return { nodeId, place, bounds: [x, y, width, height], rect }
  }

  async function goToEdits(): Promise<void> {
    const graph = canvasStore.currentGraph
    const run = shownRun.value
    if (!graph || !run) return
    const all = editedNodes(graph, run.nodes)
    const newest = editedNodes(graph, run.latestNodes)
    const nodes = run.phase === 'working' && newest.length > 0 ? newest : all
    const latest = nodes.at(-1)
    const canvas = latest && (await openGraphOf(latest))
    if (!canvas) return

    const box = computeUnionBounds(
      nodes.filter((node) => node.graph === canvas.graph).map(drawnRect),
    )
    if (box) frame(canvas, [box.x, box.y, box.width, box.height])
  }

  function dismiss(): void {
    const rootGraph = canvasStore.currentGraph?.rootGraph
    if (rootGraph) store.dismiss(toRootGraphId(rootGraph.id))
  }

  function focusCanvas(): void {
    canvasStore.canvas?.canvas.focus({ preventScroll: true })
  }

  function frame(canvas: LGraphCanvas, target: ReadOnlyRect): void {
    const { bounds, ...framing } = framingFor(target, viewportToFrameIn(canvas))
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
      if (canvas) onCleanup(onCanvasFrame(canvas, 'present', refreshIfChanged))
    },
    { immediate: true },
  )
  watch(
    () => canvasStore.currentGraph,
    () => {
      isSwitchingGraph = true
      viewSettling.start()
    },
    { immediate: true },
  )
  watch(
    [shownRun, () => canvasStore.currentGraph],
    () => {
      startOnce(viewSettling)
      refreshIfChanged()
    },
    { immediate: true },
  )

  return {
    view,
    hasRun: computed(() => shownRun.value !== null),
    turnKey: computed(() => store.openTurnKey),
    turnEdits: computed(() => shownRun.value?.nodes ?? null),
    workingAgent: computed(() => {
      const run = shownRun.value
      return run?.phase === 'working' && run.latestNodes.length > 0
        ? run.agent.name
        : null
    }),
    animates,
    goToEdits,
    focusCanvas,
    dismiss,
  }
}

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

function viewportToFrameIn(canvas: LGraphCanvas): ReadOnlyRect {
  const uncovered = uncoveredViewport(canvas)
  const hasRoom = uncovered[2] > 0 && uncovered[3] > 0
  return hasRoom ? uncovered : visibleCanvasViewport(canvas)
}

function drawnRect(node: LGraphNode): ReadOnlyRect {
  const { x, y, width, height } = nodeBox(node)
  return [x, y, width, height]
}

function isDrawn(edit: LocatedEdit): edit is DrawnEdit {
  return edit.nodeId !== null && edit.rect !== null
}

function isWaitingForDraw(edit: LocatedEdit): boolean {
  return edit.place === 'inView' && !isDrawn(edit)
}

function startOnce({ isPending, start }: ReturnType<typeof useTimeoutFn>) {
  if (!isPending.value) start()
}

function overallPlace(edits: LocatedEdit[]): EditPlace {
  const isAnyInView = edits.some(({ place }) => place === 'inView')
  return isAnyInView ? 'inView' : (edits.at(-1)?.place ?? 'inView')
}

function editedNodes(graph: LGraph, nodes: AgentEditRun['nodes']) {
  return nodes.flatMap((node) => editedNode(graph, node) ?? [])
}
