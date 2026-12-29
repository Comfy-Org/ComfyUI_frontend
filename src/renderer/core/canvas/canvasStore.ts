import { graphScopeOf, toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { Positionable } from '@comfyorg/graph-model/interfaces'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type {
  PointTuple as Point,
  ReadOnlyRect,
} from '@comfyorg/shared-frontend-utils/geometry'
import { useEventListener, whenever } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, shallowRef } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { visibleCanvasViewport } from '@/composables/canvas/visibleCanvasViewport'
import { useAppMode } from '@/composables/useAppMode'
import { useSelectionStore } from '@/core/selection/selectionStore'
import type {
  LGraph,
  LGraphCanvas,
  LGraphGroup,
  LGraphNode,
  SubgraphNode,
} from '@/lib/litegraph/src/litegraph'
import { provideViewedRootGraph } from '@/platform/workflow/management/viewedRootGraph'
import { resolveSelectable } from '@/renderer/core/canvas/litegraph/selectionAdapter'
import { useLayoutMutations } from '@/renderer/core/layout/operations/layoutMutations'
import { LayoutSource } from '@/renderer/core/layout/types'
import { useApp } from '@/scripts/appInstance'
import { isLGraphNode } from '@/utils/litegraphUtil'
import { createPositionBounds } from '@/utils/positionBounds'

let promoteRecommendedWidgets: (subgraphNode: SubgraphNode) => void

/** Called by `promotionUtils` when it loads; it imports this store. */
export function providePromoteRecommendedWidgets(
  promote: (subgraphNode: SubgraphNode) => void,
): void {
  promoteRecommendedWidgets = promote
}

export const useTitleEditorStore = defineStore('titleEditor', () => {
  const titleEditorTarget = shallowRef<LGraphNode | LGraphGroup | null>(null)

  return {
    titleEditorTarget,
  }
})

/** Screen pixels reserved at the top of the canvas for the node-selection-mode banner. */
export const NODE_PICKING_BANNER_CLEARANCE = 96

function belowNodePickingBanner(viewport: ReadOnlyRect): ReadOnlyRect {
  const [x, y, width, height] = viewport
  if (height <= NODE_PICKING_BANNER_CLEARANCE * 2) return viewport
  return [
    x,
    y + NODE_PICKING_BANNER_CLEARANCE,
    width,
    height - NODE_PICKING_BANNER_CLEARANCE,
  ]
}

export const useCanvasStore = defineStore('canvas', () => {
  /**
   * The LGraphCanvas instance.
   *
   * The root LGraphCanvas object is a shallow ref.
   */
  const canvas = shallowRef<LGraphCanvas | null>(null)
  const selectionStore = useSelectionStore()

  // Reactive scale percentage that syncs with app.canvas.ds.scale
  const appScalePercentage = ref(100)
  const updateAppScalePercentage = (scale: number) => {
    appScalePercentage.value = Math.round(scale * 100)
  }

  const { isAppMode, setMode } = useAppMode()
  const linearMode = computed({
    get: () => isAppMode.value,
    set: (val: boolean) => {
      setMode(val ? 'app' : 'graph')
    },
  })
  const isReadOnly = ref(false)

  // Set up scale synchronization when canvas is available
  let originalOnChanged: ((scale: number, offset: Point) => void) | undefined =
    undefined
  const initScaleSync = () => {
    const ds = canvas.value?.ds
    if (!ds) return

    originalOnChanged = ds.onChanged
    updateAppScalePercentage(ds.scale)

    ds.onChanged = () => {
      if (ds.scale) {
        updateAppScalePercentage(ds.scale)
      }
      originalOnChanged?.(ds.scale, ds.offset)
    }
  }

  const cleanupScaleSync = () => {
    const ds = canvas.value?.ds
    if (!ds) return
    ds.onChanged = originalOnChanged
    originalOnChanged = undefined
  }

  const getCanvas = () => {
    // GraphCanvas registers the app's canvas only after app setup finishes.
    // Graph loads, camera fits and the search box can run before that, so
    // fall back to the same canvas on the app instead of throwing.
    const current = canvas.value ?? useApp().canvasOrUndefined
    if (!current) throw new Error('getCanvas: canvas is null')
    return current
  }

  /**
   * Sets the canvas zoom level from a percentage value
   * @param percentage - Zoom percentage value (1-1000, where 1000 = 1000% zoom)
   */
  const setAppZoomFromPercentage = (percentage: number) => {
    const currentCanvas = canvas.value
    if (!currentCanvas || percentage <= 0) return

    // Convert percentage to scale (1000% = 10.0 scale)
    const newScale = percentage / 100
    const { ds } = currentCanvas
    const { element } = ds

    ds.changeScale(newScale, [element.width / 2, element.height / 2])
    currentCanvas.setDirty(true, true)

    // Update reactive value immediately for UI consistency
    updateAppScalePercentage(newScale)
  }

  const currentGraph = shallowRef<LGraph | null>(null)
  const rootGraph = computed(() => currentGraph.value?.rootGraph ?? null)
  const rootGraphId = computed(() =>
    rootGraph.value ? toRootGraphId(rootGraph.value.id) : undefined,
  )
  onScopeDispose(provideViewedRootGraph(() => rootGraph.value))
  const isInSubgraph = ref(false)
  const isGhostPlacing = ref(false)
  const isDraggingSelectionRectangle = ref(false)
  const isPickingNodes = ref(false)
  const toast = useToast()

  function startNodePicking(): void {
    const currentCanvas = canvas.value
    if (!currentCanvas || isPickingNodes.value) return
    isPickingNodes.value = true
    toast.held = true
    const selected = [...currentCanvas.selectedItems]
    const bounds = createPositionBounds(
      selected.length ? selected : (currentCanvas.graph?.nodes ?? []),
      40,
    )
    if (bounds) {
      currentCanvas.animateToBounds(bounds, {
        viewport: belowNodePickingBanner(visibleCanvasViewport(currentCanvas)),
      })
    }
  }

  function stopNodePicking(): undefined {
    if (!isPickingNodes.value) return
    isPickingNodes.value = false
    toast.held = false
    canvas.value?.deselectAll()
  }

  /** The selected items of the on-screen graph, derived from the selection store. */
  const selectedItems = computed<Positionable[]>(() => {
    const graph = currentGraph.value
    if (!graph) return []
    return selectionStore
      .selectedKeys(graphScopeOf(graph))
      .flatMap((key) => resolveSelectable(graph, key) ?? [])
  })

  const selectedNodeIds = computed<Set<NodeId>>(
    () =>
      new Set(selectedItems.value.filter(isLGraphNode).map((item) => item.id)),
  )

  whenever(
    () => canvas.value,
    (newCanvas) => {
      currentGraph.value = newCanvas.graph
      // Scoped to the on-screen graph: selection only holds items from it,
      // so removals in other graphs can't affect the live selection.
      useEventListener(
        () => currentGraph.value?.events,
        'node:before-removed',
        (e: CustomEvent<{ node: LGraphNode }>) => {
          newCanvas.deselect(e.detail.node, { notify: false })
        },
      )

      isReadOnly.value = newCanvas.read_only

      useEventListener(
        newCanvas.canvas,
        'litegraph:read-only-changed',
        (event: CustomEvent<{ readOnly: boolean }>) => {
          isReadOnly.value = event.detail.readOnly
        },
      )

      isDraggingSelectionRectangle.value = !!newCanvas.dragging_rectangle

      useEventListener(
        newCanvas.canvas,
        'litegraph:dragging-rectangle-changed',
        (event: CustomEvent<{ dragging: boolean }>) => {
          isDraggingSelectionRectangle.value = event.detail.dragging
        },
      )

      useEventListener(
        newCanvas.canvas,
        'litegraph:set-graph',
        (event: CustomEvent<{ newGraph?: LGraph; oldGraph: LGraph }>) => {
          const newGraph = event.detail.newGraph ?? newCanvas.graph // TODO: Ambiguous Graph
          currentGraph.value = newGraph
          isInSubgraph.value = Boolean(newCanvas.subgraph)
        },
      )

      useEventListener(newCanvas.canvas, 'subgraph-opened', () => {
        isInSubgraph.value = true
      })

      useEventListener(
        newCanvas.canvas,
        'subgraph-converted',
        (e: CustomEvent<{ subgraphNode: SubgraphNode }>) =>
          promoteRecommendedWidgets(e.detail.subgraphNode),
      )

      useEventListener(
        newCanvas.canvas,
        'litegraph:ghost-placement',
        (e: CustomEvent<{ active: boolean; nodeId: NodeId }>) => {
          isGhostPlacing.value = e.detail.active
          const graph = currentGraph.value
          if (e.detail.active && graph) {
            const mutations = useLayoutMutations(LayoutSource.Canvas)
            mutations.setNodeOrder(graph, e.detail.nodeId, 'front')
          }
        },
      )
    },
    { immediate: true },
  )

  return {
    canvas,
    selectedItems,
    selectedNodeIds,
    appScalePercentage,
    linearMode,
    isReadOnly,
    getCanvas,
    setAppZoomFromPercentage,
    initScaleSync,
    cleanupScaleSync,
    currentGraph,
    rootGraph,
    rootGraphId,
    isInSubgraph,
    isGhostPlacing,
    isDraggingSelectionRectangle,
    isPickingNodes,
    startNodePicking,
    stopNodePicking,
  }
})
