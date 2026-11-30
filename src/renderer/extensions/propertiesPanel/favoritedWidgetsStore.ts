import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'

import {
  nodeLocatorIdOf,
  normalizeFavoritedWidgets
} from '@/core/graph/favoritedWidgets'
import type {
  FavoritedWidget,
  StoredFavoritedWidgets
} from '@/core/graph/favoritedWidgets'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useApp } from '@/scripts/appInstance'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { parseNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { getNodeByLocatorId } from '@/utils/graphTraversalUtil'
import { getWidgetIdForNode } from '@/utils/litegraphUtil'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type { NodeWidgetsList } from '@/renderer/extensions/propertiesPanel/parameters/widgetSections'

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
    return { nodeLocatorId: nodeLocatorIdOf(node), widgetName: widget.name }
  }

  function loadFromWorkflow() {
    const graph = useApp().rootGraphOrUndefined
    if (!graph) return
    favorites.value =
      normalizeFavoritedWidgets(graph, graph.extra.favoritedWidgets)
        ?.favorites ?? []
  }

  function saveToWorkflow() {
    const graph = useApp().rootGraphOrUndefined
    if (!graph) return
    const stored: StoredFavoritedWidgets = {
      version: 2,
      favorites: favorites.value
    }
    graph.extra.favoritedWidgets = stored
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
