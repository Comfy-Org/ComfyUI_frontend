import type {
  LGraph,
  LGraphNode,
  SubgraphNode,
} from '@comfyorg/graph-model/entityRegistry'
import { parseNodeId } from '@comfyorg/graph-model/nodeId'
import {
  createNodeLocatorId,
  isNodeLocatorId,
  parseNodeLocatorId,
} from '@comfyorg/graph-model/nodeIdentification'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import {
  isWidgetNameUnreadable,
  parseWidgetId,
  widgetId,
} from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { sortBy, uniq, uniqBy } from 'es-toolkit'
import { z } from 'zod'

import { promotedInputSource } from '@/core/graph/subgraph/promotedInputWidget'
import { useWidgetFavoriteStore } from '@/stores/widgetFavoriteStore'
import { getNodeByLocatorId, mapUniqueNodes } from '@/utils/graphTraversalUtil'

interface FavoritedWidget {
  nodeLocatorId: NodeLocatorId
  widgetName: string
}

type RankedFavorite = readonly [WidgetId, { readonly rank: number }]

interface LegacyFavoritedWidgets {
  favorites: FavoritedWidget[]
}

const HOST_SCOPED_VERSION = 2

const widgetNameSchema = z
  .string()
  .min(1)
  .refine((name) => !isWidgetNameUnreadable({ name }))

const favoriteSchema = z.object({
  nodeLocatorId: z.custom<NodeLocatorId>(isNodeLocatorId),
  widgetName: widgetNameSchema,
})

const legacyNodeIdFavoriteSchema = z.object({
  nodeId: z.union([z.string(), z.number()]),
  widgetName: widgetNameSchema,
})

const storedFavoritesSchema = z.object({
  version: z.number().optional(),
  favorites: z.array(z.unknown()),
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
      widgetName: legacy.data.widgetName,
    },
  ]
}

function nodeLocatorIdOf(node: LGraphNode): NodeLocatorId {
  const graph = node.graph
  return createNodeLocatorId(
    graph && !graph.isRootGraph ? graph.id : null,
    node.id,
  )
}

function hostScopedFavorites(
  host: SubgraphNode,
  source: FavoritedWidget,
  sourceNodeId: string,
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
  favorite: FavoritedWidget,
): FavoritedWidget[] | 'ambiguous' {
  const parsed = parseNodeLocatorId(favorite.nodeLocatorId)
  const subgraphUuid = parsed?.subgraphUuid
  if (!parsed || !subgraphUuid) return [favorite]
  const promotions = mapUniqueNodes(graph, (node) =>
    node.isSubgraphNode() && node.subgraph.id === subgraphUuid
      ? hostScopedFavorites(node, favorite, parsed.localNodeId)
      : undefined,
  ).flat()
  if (promotions.length > 1) return 'ambiguous'
  return promotions.length === 1 ? promotions : [favorite]
}

function migrateUnversioned(
  graph: LGraph,
  favorites: unknown[],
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
      ambiguous,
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

/** Favorites in display order: by rank, then by `WidgetId` so equal ranks sort the same way every time. */
export function rankFavorites<T extends RankedFavorite>(
  favorites: readonly T[],
): T[] {
  return sortBy(favorites, [([, { rank }]) => rank, ([id]) => id])
}

function legacySourceOf(
  host: SubgraphNode,
  inputName: string,
): FavoritedWidget[] {
  const input = host.inputs.find(({ name }) => name === inputName)
  if (!input?.widgetId) return [hostFavorite(host, inputName)]
  const slot = host.subgraph.inputNode.slots.find(
    ({ name }) => name === inputName,
  )
  const source = promotedInputSource(host, input)
  return source && slot?.linkIds.length === 1
    ? [
        {
          nodeLocatorId: createNodeLocatorId(host.subgraph.id, source.nodeId),
          widgetName: source.widgetName,
        },
      ]
    : []
}

function hostFavorite(node: LGraphNode, widgetName: string): FavoritedWidget {
  return { nodeLocatorId: nodeLocatorIdOf(node), widgetName }
}

/**
 * The `extra.favoritedWidgets` value that older frontends read, derived from
 * a root graph's favorite components. A promoted input maps back to its
 * single interior source; one without exactly one source is left out.
 */
export function legacyFavoritedWidgets(
  graph: LGraph,
  favorites: readonly RankedFavorite[],
): LegacyFavoritedWidgets | undefined {
  const nodesById = new Map(
    mapUniqueNodes(graph, (node): [string, LGraphNode] => [
      String(node.id),
      node,
    ]),
  )
  const legacy = rankFavorites(favorites).flatMap(([id]) => {
    const { nodeId, name } = parseWidgetId(id)
    const node = nodesById.get(String(nodeId))
    if (!node) return []
    return node.isSubgraphNode()
      ? legacySourceOf(node, name)
      : [hostFavorite(node, name)]
  })
  const unique = uniqBy(legacy, ({ nodeLocatorId, widgetName }) =>
    JSON.stringify([nodeLocatorId, widgetName]),
  )
  return unique.length ? { favorites: unique } : undefined
}

/**
 * Converts a configured root graph's `extra.favoritedWidgets`, in any saved
 * format, into widget favorite components ranked in saved order, unless the
 * workflow already has favorite components. Removes it from `extra` either way.
 */
export function adoptSavedFavoritedWidgets(graph: LGraph): void {
  const stored = graph.extra.favoritedWidgets
  if (stored === undefined) return
  delete graph.extra.favoritedWidgets
  const favorites = useWidgetFavoriteStore()
  if (favorites.entries(graph.id).length) return
  const ids = uniq(
    savedFavorites(graph, stored).flatMap(({ nodeLocatorId, widgetName }) => {
      const node = getNodeByLocatorId(graph, nodeLocatorId)
      return node ? [widgetId(graph.id, node.id, widgetName)] : []
    }),
  )
  ids.forEach((id, rank) => favorites.set(id, { rank }))
}
