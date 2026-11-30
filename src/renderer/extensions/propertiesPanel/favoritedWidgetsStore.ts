import { uniqBy } from 'es-toolkit'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { z } from 'zod'

import { promotedInputSource } from '@/core/graph/subgraph/promotedInputWidget'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { SubgraphNode } from '@/lib/litegraph/src/subgraph/SubgraphNode'
import { useApp } from '@/scripts/appInstance'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import {
  createNodeLocatorId,
  isNodeLocatorId,
  parseNodeLocatorId
} from '@comfyorg/graph-model/nodeIdentification'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { parseNodeId } from '@comfyorg/graph-model/nodeId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { collectAllNodes, getNodeByLocatorId } from '@/utils/graphTraversalUtil'
import { getWidgetIdForNode } from '@/utils/litegraphUtil'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type { NodeWidgetsList } from '@/renderer/extensions/propertiesPanel/parameters/widgetSections'

interface FavoritedWidget {
  nodeLocatorId: NodeLocatorId
  widgetName: string
}

const FAVORITES_VERSION = 2

const favoriteSchema = z.object({
  nodeLocatorId: z.custom<NodeLocatorId>(isNodeLocatorId),
  widgetName: z.string().min(1)
})

const legacyNodeIdFavoriteSchema = z.object({
  nodeId: z.union([z.string(), z.number()]),
  widgetName: z.string().min(1)
})

const storedFavoritesSchema = z.object({
  version: z.number().optional(),
  favorites: z.array(z.unknown())
})

function parseFavorite(value: unknown): FavoritedWidget[] {
  const parsed = favoriteSchema.safeParse(value)
  return parsed.success ? [parsed.data] : []
}

function parseLegacyFavorite(value: unknown): FavoritedWidget[] {
  const legacy = legacyNodeIdFavoriteSchema.safeParse(value)
  if (!legacy.success) return parseFavorite(value)
  const nodeId = parseNodeId(legacy.data.nodeId)
  if (nodeId === null) return []
  return [
    {
      nodeLocatorId: createNodeLocatorId(null, nodeId),
      widgetName: legacy.data.widgetName
    }
  ]
}

function favoriteKey({ nodeLocatorId, widgetName }: FavoritedWidget) {
  return JSON.stringify([nodeLocatorId, widgetName])
}

function toRuntimeWidgetId(
  rootGraphId: string,
  { nodeLocatorId, widgetName }: FavoritedWidget
): WidgetId[] {
  const parsed = parseNodeLocatorId(nodeLocatorId)
  return parsed ? [widgetId(rootGraphId, parsed.localNodeId, widgetName)] : []
}

/** Widgets starred for the properties panel, persisted per workflow in `graph.extra.favoritedWidgets`. */
export const useFavoritedWidgetsStore = defineStore('favoritedWidgets', () => {
  const workflowStore = useWorkflowStore()
  const canvasStore = useCanvasStore()

  const favorites = ref<FavoritedWidget[]>([])

  function toFavorite(node: LGraphNode, widget: IBaseWidget): FavoritedWidget {
    return {
      nodeLocatorId: workflowStore.nodeToNodeLocatorId(node),
      widgetName: widget.name
    }
  }

  function hostScopedFavorites(
    host: SubgraphNode,
    source: FavoritedWidget,
    sourceNodeId: string
  ): FavoritedWidget[] {
    return host.inputs.flatMap((input) => {
      const promoted = promotedInputSource(host, input)
      return promoted?.nodeId === sourceNodeId &&
        promoted.widgetName === source.widgetName
        ? [
            {
              nodeLocatorId: workflowStore.nodeToNodeLocatorId(host),
              widgetName: input.name
            }
          ]
        : []
    })
  }

  function migrateLegacyFavorite(
    graph: LGraph,
    favorite: FavoritedWidget
  ): FavoritedWidget[] {
    const parsed = parseNodeLocatorId(favorite.nodeLocatorId)
    const subgraphUuid = parsed?.subgraphUuid
    if (!parsed || !subgraphUuid) return [favorite]
    const promotions = collectAllNodes(graph).flatMap((node) =>
      node.isSubgraphNode() && node.subgraph.id === subgraphUuid
        ? hostScopedFavorites(node, favorite, parsed.localNodeId)
        : []
    )
    if (promotions.length === 0) return [favorite]
    if (promotions.length === 1) return promotions
    console.warn(
      '[favoritedWidgetsStore] dropping legacy favorite promoted on several subgraph hosts',
      favorite
    )
    return []
  }

  function writeFavorites(graph: LGraph) {
    graph.extra.favoritedWidgets = {
      version: FAVORITES_VERSION,
      favorites: favorites.value
    }
  }

  function loadFromWorkflow() {
    const graph = useApp().rootGraphOrUndefined
    if (!graph) return
    const stored = storedFavoritesSchema.safeParse(graph.extra.favoritedWidgets)
    if (!stored.success) {
      favorites.value = []
      return
    }
    if (stored.data.version === FAVORITES_VERSION) {
      favorites.value = stored.data.favorites.flatMap(parseFavorite)
      return
    }
    favorites.value = uniqBy(
      stored.data.favorites
        .flatMap(parseLegacyFavorite)
        .flatMap((favorite) => migrateLegacyFavorite(graph, favorite)),
      favoriteKey
    )
    writeFavorites(graph)
  }

  function saveToWorkflow() {
    const graph = useApp().rootGraphOrUndefined
    if (!graph) return
    writeFavorites(graph)
    canvasStore.canvas?.setDirty(true, true)
  }

  const favoritedWidgetIds = computed(() => {
    const graph = useApp().rootGraphOrUndefined
    if (!graph) return new Set<WidgetId>()
    return new Set(
      favorites.value.flatMap((favorite) =>
        toRuntimeWidgetId(graph.id, favorite)
      )
    )
  })

  const validFavoritedWidgets = computed((): NodeWidgetsList => {
    const graph = useApp().rootGraphOrUndefined
    if (!graph) return []
    return favorites.value.flatMap(({ nodeLocatorId, widgetName }) => {
      const node = getNodeByLocatorId(graph, nodeLocatorId)
      const widget = node?.widgets?.find((w) => w.name === widgetName)
      return node && widget ? [{ node, widget }] : []
    })
  })

  function isFavorited(node: LGraphNode, widget: IBaseWidget): boolean {
    const id = getWidgetIdForNode(node, widget)
    return id !== undefined && favoritedWidgetIds.value.has(id)
  }

  function toggleFavorite(node: LGraphNode, widget: IBaseWidget) {
    const graph = useApp().rootGraphOrUndefined
    const id = getWidgetIdForNode(node, widget)
    if (!graph || !id) return
    favorites.value = favoritedWidgetIds.value.has(id)
      ? favorites.value.filter(
          (favorite) => !toRuntimeWidgetId(graph.id, favorite).includes(id)
        )
      : [...favorites.value, toFavorite(node, widget)]
    saveToWorkflow()
  }

  function reorderFavorites(reordered: NodeWidgetsList) {
    favorites.value = reordered.map(({ node, widget }) =>
      toFavorite(node, widget)
    )
    saveToWorkflow()
  }

  watch(() => workflowStore.activeWorkflow?.path, loadFromWorkflow, {
    immediate: true
  })

  return {
    validFavoritedWidgets,
    isFavorited,
    toggleFavorite,
    reorderFavorites
  }
})
