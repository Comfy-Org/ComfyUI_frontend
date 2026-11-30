import { uniq } from 'es-toolkit'
import { z } from 'zod'

import { promotedInputSource } from '@/core/graph/subgraph/promotedInputWidget'
import type {
  LGraph,
  LGraphNode,
  SubgraphNode
} from '@comfyorg/graph-model/entityRegistry'
import {
  createNodeLocatorId,
  isNodeLocatorId,
  parseNodeLocatorId
} from '@comfyorg/graph-model/nodeIdentification'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { parseNodeId } from '@comfyorg/graph-model/nodeId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { useWidgetFavoriteStore } from '@/stores/widgetFavoriteStore'
import { collectAllNodes } from '@/utils/graphTraversalUtil'

interface FavoritedWidget {
  nodeLocatorId: NodeLocatorId
  widgetName: string
}

const HOST_SCOPED_VERSION = 2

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

function nodeLocatorIdOf(node: LGraphNode): NodeLocatorId {
  const graph = node.graph
  return createNodeLocatorId(
    graph && !graph.isRootGraph ? graph.id : null,
    node.id
  )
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
      ? [{ nodeLocatorId: nodeLocatorIdOf(host), widgetName: input.name }]
      : []
  })
}

function moveToPromotingHost(
  graph: LGraph,
  favorite: FavoritedWidget
): FavoritedWidget[] | 'ambiguous' {
  const parsed = parseNodeLocatorId(favorite.nodeLocatorId)
  const subgraphUuid = parsed?.subgraphUuid
  if (!parsed || !subgraphUuid) return [favorite]
  const promotions = collectAllNodes(graph).flatMap((node) =>
    node.isSubgraphNode() && node.subgraph.id === subgraphUuid
      ? hostScopedFavorites(node, favorite, parsed.localNodeId)
      : []
  )
  if (promotions.length > 1) return 'ambiguous'
  return promotions.length === 1 ? promotions : [favorite]
}

function migrateUnversioned(
  graph: LGraph,
  favorites: unknown[]
): FavoritedWidget[] {
  const ambiguous: FavoritedWidget[] = []
  const migrated = favorites
    .flatMap(parseLegacyFavorite)
    .flatMap((favorite) => {
      const moved = moveToPromotingHost(graph, favorite)
      if (moved !== 'ambiguous') return moved
      ambiguous.push(favorite)
      return []
    })
  if (ambiguous.length)
    console.warn(
      '[favoritedWidgets] dropping legacy favorites promoted on several subgraph hosts',
      ambiguous
    )
  return migrated
}

function savedFavorites(graph: LGraph, stored: unknown): FavoritedWidget[] {
  const parsed = storedFavoritesSchema.safeParse(stored)
  if (!parsed.success) return []
  const { version, favorites } = parsed.data
  return version === HOST_SCOPED_VERSION
    ? favorites.flatMap(parseFavorite)
    : migrateUnversioned(graph, favorites)
}

/**
 * Moves a configured root graph's `extra.favoritedWidgets`, in any saved
 * format, into widget favorite components ranked in saved order.
 */
export function adoptSavedFavoritedWidgets(graph: LGraph): void {
  const stored = graph.extra.favoritedWidgets
  if (stored === undefined) return
  delete graph.extra.favoritedWidgets
  const favorites = useWidgetFavoriteStore()
  const ids = uniq(
    savedFavorites(graph, stored).flatMap(({ nodeLocatorId, widgetName }) => {
      const parsed = parseNodeLocatorId(nodeLocatorId)
      return parsed ? [widgetId(graph.id, parsed.localNodeId, widgetName)] : []
    })
  )
  ids.forEach((id, rank) => favorites.set(id, { rank }))
}
