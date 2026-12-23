import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { ReadOnlyRect } from '@comfyorg/shared-frontend-utils/geometry'
import { usePreferredReducedMotion, useTimeoutFn } from '@vueuse/core'
import { isEqual } from 'es-toolkit'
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
/** How long edits the user moved out of view stay unmentioned. */
const BANNER_DELAY_MS = 500
/** How much a zoom may stretch the outlines, border included, before they are laid out again. */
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
  /** The node's bounds on the canvas, which stay the same while the view moves. */
  bounds: ReadOnlyRect
}

export interface EditsBanner {
  agent: AgentEditRun['agent']
  status: OutOfSight | 'finished'
  count: number
}

interface HighlightView {
  highlight: {
    agent: AgentEditRun['agent']
    /** Where the canvas origin is on screen. */
    origin: Point
    outlines: NodeOutline[]
    /** The zoom the outlines are laid out for. */
    outlineScale: number
    /** How far the view has zoomed since. */
    outlineStretch: number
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
  let outlineScale = 0
  /** The latest update that has been in view. */
  let seenUpdate: AgentEditRun['latestNodes'] | null = null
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

  const bannerStarting = useTimeoutFn(
    () => {
      outOfSight = 'offScreen'
      refresh()
    },
    BANNER_DELAY_MS,
    { immediate: false },
  )

  function clearOutOfSight(): void {
    bannerStarting.stop()
    bannerEnding.stop()
    outOfSight = null
  }

  /**
   * Notes that the edits are out of sight and forgets it a while after they are back. An update that lands out of
   * sight counts once the view is still. One the user moved out of view gets a moment to come back first.
   */
  function trackOutOfSight(
    edits: LocatedEdit[],
    { latestNodes }: AgentEditRun,
  ): void {
    const place = overallPlace(edits)
    if (place === 'inView') {
      if (edits.some(isDrawn)) seenUpdate = latestNodes
      bannerStarting.stop()
      if (outOfSight) startOnce(bannerEnding)
      return
    }
    bannerEnding.stop()
    if (!outOfSight && place === 'offScreen' && seenUpdate === latestNodes) {
      startOnce(bannerStarting)
      return
    }
    bannerStarting.stop()
    if (!viewSettling.isPending.value) outOfSight = place
  }

  /** Laying outlines out again at each step of a zoom is slow, so they are stretched until the view is still. */
  function layOutOutlines(scale: number): void {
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

  /** Runs on every canvas frame, so it only touches the view when something changed. */
  function refresh(): void {
    const next = currentView()
    if (!isEqual(next, view.value)) view.value = next
  }

  function currentView(): HighlightView {
    const canvas = canvasStore.canvas
    const graph = canvasStore.currentGraph
    const run = shownRun.value
    if (!canvas || !graph || !run || canvas.graph !== graph) {
      cursor.clear()
      clearOutOfSight()
      outlineScale = 0
      return NOTHING_SHOWN
    }
    trackCamera(canvas)
    if (run.phase === 'finished') {
      clearOutOfSight()
      return { highlight: null, banner: finishedBanner(graph, run) }
    }
    return workingView(canvas, graph, run)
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
    trackOutOfSight(edits, run)
    return {
      highlight: workingHighlight(canvas, graph, run, edits),
      banner: outOfSight && {
        agent: run.agent,
        status: outOfSight,
        count: editedNodes(graph, run.nodes).length,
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
    const { canvasArea, openAreas } = measureChrome(canvas)
    const cursorView = cursor.advance({
      now: performance.now(),
      graph,
      camera: canvas.ds,
      update: run.latestNodes,
      nodes: inView.flatMap((edit) => withSeat(edit, canvas, openAreas)),
      awayNode: inView.length === 0 ? (drawn.at(-1)?.rect ?? null) : null,
      canvasArea,
      isWaitingForDraw: edits.some(isWaitingForDraw),
      isViewMoving: viewSettling.isPending.value,
      animates: animates(),
    })
    const outlines = shownOutlines(canvas, drawn, cursorView)
    if (outlines.length === 0 && !cursorView?.tip) return null
    layOutOutlines(canvas.ds.scale)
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

  /**
   * Outlines on the canvas. Two kinds stay on after they leave it: those the cursor reached, which would glow again
   * once put back, and while the view moves all of them, because taking outlines away slows that frame down.
   */
  function shownOutlines(
    canvas: LGraphCanvas,
    drawn: DrawnEdit[],
    cursorView: CursorView | null,
  ): NodeOutline[] {
    const [width, height] = canvas.ds.getViewportSize()
    const area = { x: 0, y: 0, width, height }
    const kept = new Set(cursorView?.reached)
    if (viewSettling.isPending.value)
      view.value.highlight?.outlines.forEach(({ nodeId }) => kept.add(nodeId))
    return drawn
      .filter(
        ({ nodeId, rect }) => kept.has(nodeId) || isOutlineVisible(rect, area),
      )
      .map(({ nodeId, bounds }) => ({ nodeId, bounds }))
  }

  /** Nothing for a node that shows only behind the minimap, where the cursor would be kept away from it. */
  function withSeat(
    { nodeId, rect }: DrawnEdit,
    canvas: LGraphCanvas,
    openAreas: ScreenRect[],
  ): CursorNode[] {
    const seat = seatOn(rect, canvas.ds.scale, openAreas, {
      hasCursor: cursor.isAt(nodeId),
    })
    return seat ? [{ nodeId, rect, seat }] : []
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
