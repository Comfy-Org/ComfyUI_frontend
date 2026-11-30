import { uniqBy } from 'es-toolkit'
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
import { collectAllNodes } from '@/utils/graphTraversalUtil'

/** One favorited widget: its node's locator and the widget name on that node. */
export interface FavoritedWidget {
  nodeLocatorId: NodeLocatorId
  widgetName: string
}

/** The persisted form of `graph.extra.favoritedWidgets`. */
export interface StoredFavoritedWidgets {
  version: typeof FAVORITES_VERSION
  favorites: FavoritedWidget[]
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

const warnedLegacyPayloads = new WeakSet<object>()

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

/** The locator of a node: its local ID, scoped by its subgraph definition when it has one. */
export function nodeLocatorIdOf(node: LGraphNode): NodeLocatorId {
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

function migrateLegacyFavorite(
  graph: LGraph,
  favorite: FavoritedWidget,
  onAmbiguous: () => void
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
  onAmbiguous()
  return []
}

/**
 * Reads `graph.extra.favoritedWidgets` in any saved format and returns it in
 * the current format, or `undefined` when nothing is stored.
 */
export function normalizeFavoritedWidgets(
  graph: LGraph,
  stored: unknown
): StoredFavoritedWidgets | undefined {
  if (stored === undefined) return undefined
  const parsed = storedFavoritesSchema.safeParse(stored)
  if (!parsed.success) return { version: FAVORITES_VERSION, favorites: [] }
  if (parsed.data.version === FAVORITES_VERSION)
    return {
      version: FAVORITES_VERSION,
      favorites: parsed.data.favorites.flatMap(parseFavorite)
    }
  const warnOnce = (favorite: FavoritedWidget) => () => {
    if (typeof stored !== 'object' || stored === null) return
    if (warnedLegacyPayloads.has(stored)) return
    warnedLegacyPayloads.add(stored)
    console.warn(
      '[favoritedWidgets] dropping legacy favorite promoted on several subgraph hosts',
      favorite
    )
  }
  return {
    version: FAVORITES_VERSION,
    favorites: uniqBy(
      parsed.data.favorites
        .flatMap(parseLegacyFavorite)
        .flatMap((favorite) =>
          migrateLegacyFavorite(graph, favorite, warnOnce(favorite))
        ),
      favoriteKey
    )
  }
}
