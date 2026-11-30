import { sortBy } from 'es-toolkit'
import { defineStore } from 'pinia'
import { computed } from 'vue'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useApp } from '@/scripts/appInstance'
import { parseWidgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { useWidgetFavoriteStore } from '@/stores/widgetFavoriteStore'
import { collectAllNodes } from '@/utils/graphTraversalUtil'
import { getWidgetIdForNode } from '@/utils/litegraphUtil'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type { NodeWidgetsList } from '@/renderer/extensions/propertiesPanel/parameters/widgetSections'

/** Widgets starred for the properties panel, ranked by their widget favorite components. */
export const useFavoritedWidgetsStore = defineStore('favoritedWidgets', () => {
  const favorites = useWidgetFavoriteStore()
  const canvasStore = useCanvasStore()

  const validFavoritedWidgets = computed((): NodeWidgetsList => {
    const graph = useApp().rootGraphOrUndefined
    if (!graph) return []
    const ranked = sortBy(favorites.entries(graph.id), [
      ([, { rank }]) => rank,
      ([id]) => id
    ])
    const live = new Map<WidgetId, NodeWidgetsList[number]>(
      collectAllNodes(graph).flatMap((node) =>
        (node.widgets ?? []).flatMap(
          (widget): [WidgetId, NodeWidgetsList[number]][] => {
            const id = getWidgetIdForNode(node, widget)
            return id ? [[id, { node, widget }]] : []
          }
        )
      )
    )
    return ranked.flatMap(([id]) => live.get(id) ?? [])
  })

  function isFavorited(node: LGraphNode, widget: IBaseWidget): boolean {
    const id = getWidgetIdForNode(node, widget)
    return id !== undefined && favorites.get(id) !== undefined
  }

  function nextRank(id: WidgetId): number {
    const ranks = favorites
      .entries(parseWidgetId(id).graphId)
      .map(([, { rank }]) => rank)
    return Math.max(-1, ...ranks) + 1
  }

  function toggleFavorite(node: LGraphNode, widget: IBaseWidget) {
    const id = getWidgetIdForNode(node, widget)
    if (!id) return
    favorites.set(id, favorites.get(id) ? undefined : { rank: nextRank(id) })
    canvasStore.canvas?.setDirty(true, true)
  }

  function reorderFavorites(reordered: NodeWidgetsList) {
    reordered.forEach(({ node, widget }, rank) => {
      const id = getWidgetIdForNode(node, widget)
      if (id) favorites.set(id, { rank })
    })
    canvasStore.canvas?.setDirty(true, true)
  }

  return {
    validFavoritedWidgets,
    isFavorited,
    toggleFavorite,
    reorderFavorites
  }
})
