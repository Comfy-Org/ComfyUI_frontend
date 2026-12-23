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

import type { ScreenRect } from './agentEditGeometry'
import {
  distanceToTopLeft,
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

interface DrawnEdit extends LocatedEdit {
  nodeId: NodeId
  rect: ScreenRect
}

interface BadgeHolder {
  update: AgentEditRun['latestNodes']
  graph: LGraph
  nodeId: NodeId | null
}

interface HighlightView {
  highlight: {
    agent: AgentEditRun['agent']
    scale: number
    outlines: DrawnEdit[]
    badge: { rect: ScreenRect; visible: ScreenRect } | null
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
  let badgeHolder: BadgeHolder | null = null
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
        visible: insideChrome(uncoveredViewport(canvas)),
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
    const edits = locateLatest(canvas, graph, run)
    const place = overallPlace(edits)
    if (place !== 'inView' && !viewSettling.isPending.value) store.showBanner()

    const { agent, phase } = run
    return {
      highlight: workingHighlight(canvas, graph, run, edits),
      banner: store.run?.showsBanner
        ? { agent, phase, place, count: editedNodes(graph, run.nodes).length }
        : null,
    }
  }

  function workingHighlight(
    canvas: LGraphCanvas,
    graph: LGraph,
    run: AgentEditRun,
    edits: LocatedEdit[],
  ): HighlightView['highlight'] {
    const outlines = edits.filter(isDrawn)
    const badged = edits.some(isWaitingForDraw)
      ? undefined
      : badgedEdit(canvas, graph, run, outlines)
    if (outlines.length === 0) return null
    return {
      agent: run.agent,
      scale: canvas.ds.scale,
      outlines,
      badge: badged
        ? { rect: badged.rect, visible: visibleArea(canvas) }
        : null,
    }
  }

  /** The top-left node in view, kept until it leaves view or another update arrives. */
  function badgedEdit(
    canvas: LGraphCanvas,
    graph: LGraph,
    { latestNodes: update }: AgentEditRun,
    outlines: DrawnEdit[],
  ): DrawnEdit | undefined {
    const inView = outlines.filter(({ place }) => place === 'inView')
    if (badgeHolder?.update === update) {
      const held = heldEdit(graph, inView)
      if (held || viewSettling.isPending.value) return held
    }

    const next = topLeftOf(inView, visibleArea(canvas))
    badgeHolder = { update, graph, nodeId: next?.nodeId ?? null }
    return next
  }

  function heldEdit(graph: LGraph, inView: DrawnEdit[]): DrawnEdit | undefined {
    if (badgeHolder?.graph !== graph) return undefined
    const { nodeId } = badgeHolder
    return inView.find((edit) => edit.nodeId === nodeId)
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

function topLeftOf(
  edits: DrawnEdit[],
  visible: ScreenRect,
): DrawnEdit | undefined {
  return edits
    .map((edit) => ({ edit, distance: distanceToTopLeft(edit.rect, visible) }))
    .sort(
      (a, b) =>
        a.distance - b.distance ||
        String(a.edit.nodeId).localeCompare(String(b.edit.nodeId)),
    )[0]?.edit
}

function editedNodes(graph: LGraph, nodes: AgentEditRun['nodes']) {
  return nodes.flatMap((node) => editedNode(graph, node) ?? [])
}
