import { useEventListener, whenever } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, shallowRef } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useAppMode } from '@/composables/useAppMode'
import { useApp } from '@/scripts/appInstance'
import { visibleCanvasViewport } from '@/composables/canvas/visibleCanvasViewport'

import type {
  PointTuple as Point,
  ReadOnlyRect,
} from '@comfyorg/shared-frontend-utils/geometry'
import type { Positionable } from '@comfyorg/graph-model/interfaces'
import type {
  LGraph,
  LGraphCanvas,
  LGraphGroup,
  LGraphNode,
  SubgraphNode,
} from '@/lib/litegraph/src/litegraph'
import { resolveSelectable } from '@/renderer/core/canvas/litegraph/selectionAdapter'
import { useSelectionStore } from '@/core/selection/selectionStore'
import { provideViewedRootGraph } from '@/platform/workflow/management/viewedRootGraph'
import { useLayoutMutations } from '@/renderer/core/layout/operations/layoutMutations'
import { LayoutSource } from '@/renderer/core/layout/types'
import { graphScopeOf, toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { isLGraphNode } from '@/utils/litegraphUtil'
import { createPositionBounds } from '@/utils/positionBounds'

let promoteRecommendedWidgets: (subgraphNode: SubgraphNode) => void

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
  const canvas = shallowRef<LGraphCanvas | null>(null)
  const selectionStore = useSelectionStore()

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
    const current = canvas.value ?? useApp().canvasOrUndefined
    if (!current) throw new Error('getCanvas: canvas is null')
    return current
  }

  const setAppZoomFromPercentage = (percentage: number) => {
    const currentCanvas = canvas.value
    if (!currentCanvas || percentage <= 0) return

    const newScale = percentage / 100
    const { ds } = currentCanvas
    const { element } = ds

    ds.changeScale(newScale, [element.width / 2, element.height / 2])
    currentCanvas.setDirty(true, true)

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

      useEventListener(
        newCanvas.canvas,
        'litegraph:set-graph',
        (event: CustomEvent<{ newGraph?: LGraph; oldGraph: LGraph }>) => {
          const newGraph = event.detail.newGraph ?? newCanvas.graph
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
    isPickingNodes,
    startNodePicking,
    stopNodePicking,
  }
})
