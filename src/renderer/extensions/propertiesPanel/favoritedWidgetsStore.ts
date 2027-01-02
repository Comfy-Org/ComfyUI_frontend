import { parseNodeId } from '@comfyorg/graph-model/nodeId'
import { isNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { z } from 'zod'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type { NodeWidgetsList } from '@/renderer/extensions/propertiesPanel/parameters/widgetSections'
import { useApp } from '@/scripts/appInstance'
import { getNodeByLocatorId } from '@/utils/graphTraversalUtil'

interface FavoritedWidgetId {
  nodeLocatorId: NodeLocatorId
  widgetName: string
}

const storedFavoriteSchema = z.union([
  z.object({
    nodeLocatorId: z.custom<NodeLocatorId>(isNodeLocatorId),
    widgetName: z.string().min(1),
  }),
  z.object({
    nodeId: z.union([z.string(), z.number()]),
    widgetName: z.string().min(1),
  }),
])

const storedFavoritesSchema = z.object({ favorites: z.array(z.unknown()) })

/** Widgets starred for the properties panel, persisted per workflow in `graph.extra.favoritedWidgets`. */
export const useFavoritedWidgetsStore = defineStore('favoritedWidgets', () => {
  const workflowStore = useWorkflowStore()
  const canvasStore = useCanvasStore()

  const favorites = ref<FavoritedWidgetId[]>([])

  function toFavoriteId(node: LGraphNode, widgetName: string) {
    return {
      nodeLocatorId: workflowStore.nodeToNodeLocatorId(node),
      widgetName,
    }
  }

  function indexOfFavorite(node: LGraphNode, widgetName: string) {
    const { nodeLocatorId } = toFavoriteId(node, widgetName)
    return favorites.value.findIndex(
      (fav) =>
        fav.nodeLocatorId === nodeLocatorId && fav.widgetName === widgetName,
    )
  }

  function parseStoredFavorite(value: unknown): FavoritedWidgetId | null {
    const parsed = storedFavoriteSchema.safeParse(value)
    if (!parsed.success) return null
    const stored = parsed.data
    if ('nodeLocatorId' in stored) return stored
    const nodeId = parseNodeId(stored.nodeId)
    if (nodeId === null) return null
    return {
      nodeLocatorId: workflowStore.nodeIdToNodeLocatorId(nodeId),
      widgetName: stored.widgetName,
    }
  }

  function loadFromWorkflow() {
    const graph = useApp().rootGraphOrUndefined
    if (!graph) return
    const stored = storedFavoritesSchema.safeParse(graph.extra.favoritedWidgets)
    favorites.value = stored.success
      ? stored.data.favorites
          .map(parseStoredFavorite)
          .filter((fav) => fav !== null)
      : []
  }

  function saveToWorkflow() {
    const graph = useApp().rootGraphOrUndefined
    if (!graph) return
    graph.extra.favoritedWidgets = { favorites: favorites.value }
    canvasStore.canvas?.setDirty(true, true)
  }

  const validFavoritedWidgets = computed((): NodeWidgetsList => {
    const graph = useApp().rootGraphOrUndefined
    if (!graph) return []
    return favorites.value.flatMap(({ nodeLocatorId, widgetName }) => {
      const node = getNodeByLocatorId(graph, nodeLocatorId)
      const widget = node?.widgets?.find((w) => w.name === widgetName)
      return node && widget ? [{ node, widget }] : []
    })
  })

  function isFavorited(node: LGraphNode, widgetName: string): boolean {
    return indexOfFavorite(node, widgetName) !== -1
  }

  function toggleFavorite(node: LGraphNode, widgetName: string) {
    const index = indexOfFavorite(node, widgetName)
    favorites.value =
      index === -1
        ? [...favorites.value, toFavoriteId(node, widgetName)]
        : favorites.value.filter((_, i) => i !== index)
    saveToWorkflow()
  }

  function reorderFavorites(reordered: NodeWidgetsList) {
    favorites.value = reordered.map(({ node, widget }) =>
      toFavoriteId(node, widget.name),
    )
    saveToWorkflow()
  }

  watch(() => workflowStore.activeWorkflow?.path, loadFromWorkflow, {
    immediate: true,
  })

  return {
    validFavoritedWidgets,
    isFavorited,
    toggleFavorite,
    reorderFavorites,
  }
})
