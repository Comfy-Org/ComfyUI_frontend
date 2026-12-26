import QuickLRU from '@alloc/quick-lru'
import { partition } from 'es-toolkit/compat'
import { defineStore } from 'pinia'

import { useCachedRequest } from '@/composables/useCachedRequest'
import { useComfyRegistryService } from '@/services/comfyRegistryService'
import type { components, operations } from '@/types/comfyRegistryTypes'

const PACK_LIST_CACHE_SIZE = 20
const PACK_BY_ID_CACHE_SIZE = 64

type NodePack = components['schemas']['Node']
type ListPacksParams = operations['listAllNodes']['parameters']['query']
type ListPacksResult =
  operations['listAllNodes']['responses'][200]['content']['application/json']
type GetNodeDefsParams = operations['ListComfyNodes']['parameters']['query'] & {
  packId: components['schemas']['Node']['id']
  version: components['schemas']['NodeVersion']['version']
}
type GetPackByIdPath = operations['getNode']['parameters']['path']['nodeId']
type GetPackByVersionPath = operations['getNodeVersion']['parameters']['path']

const isNodePack = (pack: NodePack | undefined): pack is NodePack => {
  return pack !== undefined && 'id' in pack
}

function rememberResolvedPacks(
  nodes: readonly NodePack[],
  cache: QuickLRU<NodePack['id'], NodePack>,
  pendingIds: Set<string>,
  resolvedPacks: NodePack[],
) {
  for (const pack of nodes) {
    if (!pack.id) continue
    if (pendingIds.has(pack.id)) resolvedPacks.push(pack)
    cache.set(pack.id, pack)
    pendingIds.delete(pack.id)
  }
}

function rememberCachedPendingPacks(
  cache: QuickLRU<NodePack['id'], NodePack>,
  pendingIds: Set<string>,
  resolvedPacks: NodePack[],
) {
  const resolvedIds = new Set(
    resolvedPacks.flatMap((pack) => (pack.id ? [pack.id] : [])),
  )
  for (const id of pendingIds) {
    const pack = cache.get(id)
    if (!isNodePack(pack) || !pack.id) continue
    if (!resolvedIds.has(pack.id)) {
      resolvedPacks.push(pack)
      resolvedIds.add(pack.id)
    }
    pendingIds.delete(id)
  }
}

function packPageCapacity(
  servedLimit: number | undefined,
  requestedCount: number,
): number {
  if (servedLimit === undefined || servedLimit <= 0) return requestedCount
  return servedLimit
}

function packPageContinues(
  page: ListPacksResult | null,
  pageNumber: number,
  requestedCount: number,
  hasNewRequestedPack: boolean,
): boolean {
  if (!page) return false
  if (!hasNewRequestedPack) return false
  if (page.totalPages !== undefined && pageNumber >= page.totalPages) {
    return false
  }
  const nodeCount = page.nodes?.length ?? 0
  return nodeCount >= packPageCapacity(page.limit, requestedCount)
}

function pageHasNewRequestedPack(
  nodes: readonly NodePack[],
  requestedIds: ReadonlySet<string>,
  seenRequestedIds: Set<string>,
): boolean {
  let hasNew = false
  for (const pack of nodes) {
    if (!pack.id || !requestedIds.has(pack.id)) continue
    if (seenRequestedIds.has(pack.id)) continue
    seenRequestedIds.add(pack.id)
    hasNew = true
  }
  return hasNew
}

async function fetchPendingPackPages(
  listAllPacks: ReturnType<typeof useComfyRegistryService>['listAllPacks'],
  cache: QuickLRU<NodePack['id'], NodePack>,
  nodeIds: string[],
  signal: AbortSignal,
  resolvedPacks: NodePack[],
) {
  const pendingIds = new Set(nodeIds)
  const requestedIds = new Set(nodeIds)
  const seenRequestedIds = new Set<string>()
  let page = 1

  while (pendingIds.size > 0) {
    const pageResult = await listAllPacks(
      { node_id: nodeIds, limit: nodeIds.length, page },
      signal,
    )
    const hasNewRequestedPack = pageHasNewRequestedPack(
      pageResult?.nodes ?? [],
      requestedIds,
      seenRequestedIds,
    )
    rememberCachedPendingPacks(cache, pendingIds, resolvedPacks)
    if (pageResult) {
      rememberResolvedPacks(
        pageResult.nodes ?? [],
        cache,
        pendingIds,
        resolvedPacks,
      )
    }
    if (
      !packPageContinues(pageResult, page, nodeIds.length, hasNewRequestedPack)
    ) {
      break
    }
    page += 1
  }
}

/**
 * Store for managing remote custom nodes
 */
export const useComfyRegistryStore = defineStore('comfyRegistry', () => {
  const registryService = useComfyRegistryService()

  let getPacksByIdController: AbortController | null = null
  const getPacksByIdCache = new QuickLRU<NodePack['id'], NodePack>({
    maxSize: PACK_BY_ID_CACHE_SIZE,
  })

  /**
   * Get a list of all node packs from the registry
   */
  const listAllPacks = useCachedRequest<ListPacksParams, ListPacksResult>(
    registryService.listAllPacks,
    { maxSize: PACK_LIST_CACHE_SIZE },
  )

  /**
   * Get a pack by its ID from the registry
   */
  const getPackById = useCachedRequest<GetPackByIdPath, NodePack>(
    async (params) => {
      if (!params) return null
      return registryService.getPackById(params)
    },
    { maxSize: PACK_BY_ID_CACHE_SIZE },
  )

  const getPackByVersion = useCachedRequest<
    GetPackByVersionPath,
    components['schemas']['NodeVersion']
  >(
    ({ nodeId, versionId }, signal) =>
      registryService.getPackByVersion(nodeId, versionId, signal),
    { maxSize: PACK_BY_ID_CACHE_SIZE },
  )

  /**
   * Get a list of packs by their IDs from the registry
   */
  const getPacksByIds = async (ids: NodePack['id'][]): Promise<NodePack[]> => {
    const [cachedPacksIds, uncachedPacksIds] = partition(ids, (id) =>
      getPacksByIdCache.has(id),
    )

    const resolvedPacks = cachedPacksIds
      .map((id) => getPacksByIdCache.get(id))
      .filter(isNodePack)

    const nodeIds = uncachedPacksIds.filter(
      (id): id is string => id !== undefined,
    )
    if (!nodeIds.length) return resolvedPacks

    getPacksByIdController = new AbortController()
    await fetchPendingPackPages(
      registryService.listAllPacks,
      getPacksByIdCache,
      nodeIds,
      getPacksByIdController.signal,
      resolvedPacks,
    )

    return resolvedPacks
  }

  /**
   * Get the node definitions for a pack
   */
  const getNodeDefs = useCachedRequest<
    GetNodeDefsParams,
    operations['ListComfyNodes']['responses'][200]['content']['application/json']
  >(registryService.getNodeDefs, { maxSize: PACK_BY_ID_CACHE_SIZE })

  /**
   * Search for packs by pack name or node names
   */
  const search = useCachedRequest<
    operations['searchNodes']['parameters']['query'],
    ListPacksResult
  >(registryService.search, { maxSize: PACK_LIST_CACHE_SIZE })

  /**
   * Get the node pack that contains a specific ComfyUI node by its name.
   * Results are cached to avoid redundant API calls.
   *
   * @see {@link useComfyRegistryService.inferPackFromNodeName} for details on the ranking algorithm
   */
  const inferPackFromNodeName = useCachedRequest<
    operations['getNodeByComfyNodeName']['parameters']['path']['comfyNodeName'],
    NodePack
  >(registryService.inferPackFromNodeName, { maxSize: PACK_BY_ID_CACHE_SIZE })

  const clearCache = () => {
    getNodeDefs.clear()
    listAllPacks.clear()
    getPackById.clear()
    getPackByVersion.clear()
    inferPackFromNodeName.clear()
  }

  const cancelRequests = () => {
    getNodeDefs.cancel()
    listAllPacks.cancel()
    getPackById.cancel()
    getPackByVersion.cancel()
    inferPackFromNodeName.cancel()
    getPacksByIdController?.abort()
  }

  return {
    listAllPacks,
    getPackById,
    getPackByVersion,
    getPacksByIds: {
      call: getPacksByIds,
      cancel: () => getPacksByIdController?.abort(),
    },
    getNodeDefs,
    search,
    inferPackFromNodeName,

    clearCache,
    cancelRequests,

    isLoading: registryService.isLoading,
    error: registryService.error,
  }
})
