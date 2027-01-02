import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import { useComfyRegistryService } from '@/services/comfyRegistryService'
import { useComfyRegistryStore } from '@/stores/comfyRegistryStore'
import type { components, operations } from '@/types/comfyRegistryTypes'

vi.mock(import('@/services/comfyRegistryService'), () => ({
  useComfyRegistryService: vi.fn(),
}))

const mockNodePack: components['schemas']['Node'] = {
  id: 'test-pack-id',
  name: 'Test Pack',
  description: 'A test node pack',
  downloads: 1000,
  publisher: {
    id: 'test-publisher',
    name: 'Test Publisher',
  },
  latest_version: {
    id: 'test-version',
    version: '1.0.0',
    createdAt: '2023-01-01T00:00:00Z',
  },
}

const mockNodePack2: components['schemas']['Node'] = {
  id: 'test-pack-id-2',
  name: 'Test Pack 2',
  description: 'A second test node pack',
  downloads: 1000,
  publisher: {
    id: 'test-publisher',
    name: 'Test Publisher',
  },
  latest_version: {
    id: 'test-version',
    version: '1.0.0',
    createdAt: '2023-01-01T00:00:00Z',
  },
}

const mockNodePack3: components['schemas']['Node'] = {
  id: 'test-pack-id-3',
  name: 'Test Pack 3',
  description: 'A third test node pack',
  downloads: 1000,
  publisher: {
    id: 'test-publisher',
    name: 'Test Publisher',
  },
  latest_version: {
    id: 'test-version',
    version: '1.0.0',
    createdAt: '2023-01-01T00:00:00Z',
  },
}

const mockListResult: operations['listAllNodes']['responses'][200]['content']['application/json'] =
  {
    nodes: [mockNodePack],
    total: 1,
    page: 1,
    limit: 10,
  }

const packsPastDefaultPage = Array.from(
  { length: 25 },
  (_, index) => `installed-pack-${index + 1}`,
)

const packsPastRegistryPageMax = Array.from(
  { length: 101 },
  (_, index) => `clamped-pack-${index + 1}`,
)

type ListPacksQuery = operations['listAllNodes']['parameters']['query']
type ListPacksPage =
  operations['listAllNodes']['responses'][200]['content']['application/json']

const REGISTRY_PAGE_MAX = 100

function nodePacks(ids: string[]): components['schemas']['Node'][] {
  return ids.map((id) => ({ id, name: id }))
}

function firstPageOfRequestedPacks(
  params: ListPacksQuery | undefined,
): ListPacksPage {
  const requestedIds = params?.node_id ?? []
  const pageSize = params?.limit ?? 10
  return {
    nodes: nodePacks(requestedIds.slice(0, pageSize)),
    total: requestedIds.length,
    page: 1,
    limit: pageSize,
  }
}

function clampedPagesOfRequestedPacks(
  params: ListPacksQuery | undefined,
): ListPacksPage {
  const requestedIds = params?.node_id ?? []
  const pageSize = Math.min(params?.limit ?? 10, REGISTRY_PAGE_MAX)
  const page = params?.page ?? 1
  const start = (page - 1) * pageSize
  return {
    nodes: nodePacks(requestedIds.slice(start, start + pageSize)),
    total: requestedIds.length,
    page,
    limit: pageSize,
    totalPages: Math.ceil(requestedIds.length / pageSize),
  }
}

function registeredPagesOfRequestedPacks(registeredIds: ReadonlySet<string>) {
  return (params: ListPacksQuery | undefined): ListPacksPage => {
    const matchedIds = (params?.node_id ?? []).filter((id) =>
      registeredIds.has(id),
    )
    const pageSize = Math.min(params?.limit ?? 10, REGISTRY_PAGE_MAX)
    const page = params?.page ?? 1
    const start = (page - 1) * pageSize
    return {
      nodes: nodePacks(matchedIds.slice(start, start + pageSize)),
      total: matchedIds.length,
      page,
      limit: pageSize,
      totalPages: Math.ceil(matchedIds.length / pageSize),
    }
  }
}

describe('useComfyRegistryStore', () => {
  let mockRegistryService: {
    isLoading: ReturnType<typeof ref<boolean>>
    error: ReturnType<typeof ref<string | null>>
    listAllPacks: ReturnType<typeof vi.fn>
    getPackById: ReturnType<typeof vi.fn>
    inferPackFromNodeName: ReturnType<typeof vi.fn>
    search: ReturnType<typeof vi.fn>
    getPackVersions: ReturnType<typeof vi.fn>
    getPackByVersion: ReturnType<typeof vi.fn>
    getPublisherById: ReturnType<typeof vi.fn>
    listPacksForPublisher: ReturnType<typeof vi.fn>
    getNodeDefs: ReturnType<typeof vi.fn>
    postPackReview: ReturnType<typeof vi.fn>
  }

  beforeEach(() => {
    mockRegistryService = {
      isLoading: ref(false),
      error: ref(null),
      listAllPacks: vi.fn().mockImplementation((params) => {
        // If node_id is provided, return specific nodes
        if (params.node_id) {
          return Promise.resolve({
            nodes: params.node_id
              .map((id: string) => {
                switch (id) {
                  case 'test-pack-id':
                    return mockNodePack
                  case 'test-pack-id-2':
                    return mockNodePack2
                  case 'test-pack-id-3':
                    return mockNodePack3
                  default:
                    return null
                }
              })
              .filter(Boolean),
            total: params.node_id.length,
            page: 1,
            limit: 10,
          })
        }
        // Otherwise return paginated results
        return Promise.resolve(mockListResult)
      }),
      getPackById: vi.fn().mockResolvedValue(mockNodePack),
      inferPackFromNodeName: vi.fn().mockResolvedValue(mockNodePack),
      search: vi.fn().mockResolvedValue(mockListResult),
      getPackVersions: vi.fn().mockResolvedValue([]),
      getPackByVersion: vi.fn().mockResolvedValue({}),
      getPublisherById: vi.fn().mockResolvedValue({}),
      listPacksForPublisher: vi.fn().mockResolvedValue([]),
      getNodeDefs: vi.fn().mockResolvedValue({}),
      postPackReview: vi.fn().mockResolvedValue({}),
    }

    vi.mocked(useComfyRegistryService).mockReturnValue(
      mockRegistryService as Partial<
        ReturnType<typeof useComfyRegistryService>
      > as ReturnType<typeof useComfyRegistryService>,
    )
  })

  afterEach(() => {
    useComfyRegistryStore().clearCache()
  })

  it('should fetch and store packs', async () => {
    const store = useComfyRegistryStore()
    const params = { page: 1, limit: 10 }

    const result = await store.listAllPacks.call(params)

    expect(result).toEqual(mockListResult)
    expect(mockRegistryService.listAllPacks).toHaveBeenCalledWith(
      params,
      expect.any(Object), // abort signal
    )
  })

  it('should handle empty nodes array in response', async () => {
    const emptyResult = {
      nodes: undefined,
      total: 0,
      page: 1,
      limit: 10,
    }
    mockRegistryService.listAllPacks.mockResolvedValueOnce(emptyResult)

    const store = useComfyRegistryStore()
    const result = await store.listAllPacks.call({ page: 1, limit: 10 })

    expect(result).toEqual(emptyResult)
  })

  it('should fetch a pack by ID', async () => {
    const store = useComfyRegistryStore()
    const packId = 'test-pack-id'

    const result = await store.getPackById.call(packId)

    expect(result).toEqual(mockNodePack)
    expect(mockRegistryService.getPackById).toHaveBeenCalledWith(packId)
  })

  it('should return null when fetching a pack with null ID', async () => {
    const store = useComfyRegistryStore()
    vi.spyOn(store.getPackById, 'call').mockResolvedValueOnce(null)

    const result = await store.getPackById.call(null!)

    expect(result).toBeNull()
    expect(mockRegistryService.getPackById).not.toHaveBeenCalled()
  })

  it('should handle service errors gracefully', async () => {
    mockRegistryService.listAllPacks.mockResolvedValueOnce(null)

    const store = useComfyRegistryStore()
    const result = await store.listAllPacks.call({ page: 1, limit: 10 })

    expect(result).toBeNull()
  })

  it('should fetch packs by IDs', async () => {
    const store = useComfyRegistryStore()
    const packIds = ['test-pack-id', 'test-pack-id-2', 'test-pack-id-3']
    const result = await store.getPacksByIds.call(packIds)

    expect(result).toEqual([mockNodePack, mockNodePack2, mockNodePack3])
    expect(mockRegistryService.listAllPacks).toHaveBeenCalledWith(
      { node_id: packIds, limit: packIds.length, page: 1 },
      expect.any(Object), // abort signal
    )
  })

  it('returns every pack requested past the default page', async () => {
    mockRegistryService.listAllPacks.mockImplementation(
      (params?: ListPacksQuery) =>
        Promise.resolve(firstPageOfRequestedPacks(params)),
    )
    const store = useComfyRegistryStore()

    const result = await store.getPacksByIds.call(packsPastDefaultPage)
    const ids = result.map((pack) => pack.id)

    expect(ids).toEqual(expect.arrayContaining(packsPastDefaultPage))
    expect(ids).toHaveLength(packsPastDefaultPage.length)
  })

  it('returns every pack when the registry clamps the page', async () => {
    mockRegistryService.listAllPacks.mockImplementation(
      (params?: ListPacksQuery) =>
        Promise.resolve(clampedPagesOfRequestedPacks(params)),
    )
    const store = useComfyRegistryStore()

    const result = await store.getPacksByIds.call(packsPastRegistryPageMax)
    const ids = result.map((pack) => pack.id)

    expect(ids).toEqual(expect.arrayContaining(packsPastRegistryPageMax))
    expect(ids).toHaveLength(packsPastRegistryPageMax.length)
  })

  it('stops after one page when some requested packs are not registered', async () => {
    const requestedIds = Array.from(
      { length: 89 },
      (_, index) => `mixed-pack-${index + 1}`,
    )
    const registeredIds = requestedIds.slice(0, 79)
    mockRegistryService.listAllPacks.mockImplementation(
      (params?: ListPacksQuery) =>
        Promise.resolve(
          registeredPagesOfRequestedPacks(new Set(registeredIds))(params),
        ),
    )
    const store = useComfyRegistryStore()

    const result = await store.getPacksByIds.call(requestedIds)

    expect(mockRegistryService.listAllPacks).toHaveBeenCalledTimes(1)
    expect(result.map((pack) => pack.id)).toEqual(registeredIds)
  })

  it('stops without an empty page when the last page is exactly full', async () => {
    const requestedIds = Array.from(
      { length: REGISTRY_PAGE_MAX + 50 },
      (_, index) => `boundary-pack-${index + 1}`,
    )
    const registeredIds = requestedIds.slice(0, REGISTRY_PAGE_MAX)
    mockRegistryService.listAllPacks.mockImplementation(
      (params?: ListPacksQuery) =>
        Promise.resolve(
          registeredPagesOfRequestedPacks(new Set(registeredIds))(params),
        ),
    )
    const store = useComfyRegistryStore()

    const result = await store.getPacksByIds.call(requestedIds)

    expect(mockRegistryService.listAllPacks).toHaveBeenCalledTimes(1)
    expect(result.map((pack) => pack.id)).toEqual(registeredIds)
  })

  it('keeps packs from an earlier page when a later page is null', async () => {
    const requestedIds = Array.from(
      { length: REGISTRY_PAGE_MAX + 1 },
      (_, index) => `later-null-pack-${index + 1}`,
    )
    mockRegistryService.listAllPacks.mockImplementation(
      (params?: ListPacksQuery) => {
        if ((params?.page ?? 1) > 1) return Promise.resolve(null)
        return Promise.resolve(clampedPagesOfRequestedPacks(params))
      },
    )
    const store = useComfyRegistryStore()

    const result = await store.getPacksByIds.call(requestedIds)

    expect(mockRegistryService.listAllPacks).toHaveBeenCalledWith(
      { node_id: requestedIds, limit: requestedIds.length, page: 2 },
      expect.any(Object),
    )
    expect(result.map((pack) => pack.id)).toEqual(
      requestedIds.slice(0, REGISTRY_PAGE_MAX),
    )
  })

  it('keeps paging when overlapping lookups cached a later page first', async () => {
    const pageSize = 10
    const requestedIds = Array.from(
      { length: 25 },
      (_, index) => `overlap-pack-${index + 1}`,
    )
    const overlappingIds = requestedIds.slice(10, 20)
    const pageOf = (params?: ListPacksQuery): ListPacksPage => {
      const ids = params?.node_id ?? []
      const page = params?.page ?? 1
      const start = (page - 1) * pageSize
      return {
        nodes: nodePacks(ids.slice(start, start + pageSize)),
        total: ids.length,
        page,
        limit: pageSize,
        totalPages: Math.ceil(ids.length / pageSize),
      }
    }
    let releaseFirst: (page: ListPacksPage) => void = () => {}
    const firstPage = new Promise<ListPacksPage>((resolve) => {
      releaseFirst = resolve
    })

    mockRegistryService.listAllPacks.mockImplementation(
      (params?: ListPacksQuery) => {
        const isFirstLookupFirstPage =
          params?.node_id?.length === requestedIds.length &&
          (params.page ?? 1) === 1
        if (isFirstLookupFirstPage) return firstPage
        return Promise.resolve(pageOf(params))
      },
    )

    const store = useComfyRegistryStore()
    const firstResult = store.getPacksByIds.call(requestedIds)
    await store.getPacksByIds.call(overlappingIds)
    releaseFirst(pageOf({ node_id: requestedIds, limit: 25, page: 1 }))
    const firstPacks = await firstResult

    const ids = firstPacks.map((pack) => pack.id)
    expect(ids).toEqual(expect.arrayContaining(requestedIds))
    expect(ids).toHaveLength(requestedIds.length)
  })

  it('stops when the registry repeats a page', async () => {
    const requestedIds = Array.from(
      { length: 25 },
      (_, index) => `repeat-pack-${index + 1}`,
    )
    mockRegistryService.listAllPacks.mockImplementation(
      (params?: ListPacksQuery) =>
        Promise.resolve({
          nodes: nodePacks((params?.node_id ?? []).slice(0, 10)),
          total: requestedIds.length,
          page: params?.page ?? 1,
          limit: 10,
        }),
    )
    const store = useComfyRegistryStore()

    const result = await store.getPacksByIds.call(requestedIds)

    expect(mockRegistryService.listAllPacks).toHaveBeenCalledTimes(2)
    expect(result.map((pack) => pack.id)).toEqual(requestedIds.slice(0, 10))
  })

  it('returns a pack another lookup cached while this one waited', async () => {
    const sharedId = 'concurrent-pack'
    const onlyFirstId = 'concurrent-pack-other'
    const sharedPack = { id: sharedId, name: sharedId }
    const onlyFirstPack = { id: onlyFirstId, name: onlyFirstId }
    let releaseFirst: (page: ListPacksPage) => void = () => {}
    const firstPage = new Promise<ListPacksPage>((resolve) => {
      releaseFirst = resolve
    })

    mockRegistryService.listAllPacks.mockImplementation(
      (params?: ListPacksQuery) => {
        const requestedIds = params?.node_id ?? []
        if (requestedIds.includes(onlyFirstId)) return firstPage
        return Promise.resolve({
          nodes: [sharedPack],
          total: 1,
          page: 1,
          limit: requestedIds.length,
        })
      },
    )

    const store = useComfyRegistryStore()
    const firstResult = store.getPacksByIds.call([sharedId, onlyFirstId])
    const secondResult = await store.getPacksByIds.call([sharedId])
    releaseFirst({
      nodes: [onlyFirstPack],
      total: 2,
      page: 1,
      limit: 2,
    })
    const firstPacks = await firstResult

    expect(secondResult.map((pack) => pack.id)).toEqual([sharedId])
    expect(firstPacks.map((pack) => pack.id)).toEqual([sharedId, onlyFirstId])
  })

  it('returns a pack another lookup cached when this request fails', async () => {
    const sharedId = 'failed-page-pack'
    const onlyFirstId = 'failed-page-pack-other'
    const sharedPack = { id: sharedId, name: sharedId }
    let releaseFirst: (page: ListPacksPage | null) => void = () => {}
    const firstPage = new Promise<ListPacksPage | null>((resolve) => {
      releaseFirst = resolve
    })

    mockRegistryService.listAllPacks.mockImplementation(
      (params?: ListPacksQuery) => {
        const requestedIds = params?.node_id ?? []
        if (requestedIds.includes(onlyFirstId)) return firstPage
        return Promise.resolve({
          nodes: [sharedPack],
          total: 1,
          page: 1,
          limit: requestedIds.length,
        })
      },
    )

    const store = useComfyRegistryStore()
    const firstResult = store.getPacksByIds.call([sharedId, onlyFirstId])
    const secondResult = await store.getPacksByIds.call([sharedId])
    releaseFirst(null)
    const firstPacks = await firstResult

    expect(secondResult.map((pack) => pack.id)).toEqual([sharedId])
    expect(firstPacks.map((pack) => pack.id)).toEqual([sharedId])
  })

  describe('getPackByVersion', () => {
    const packVersion: components['schemas']['NodeVersion'] = {
      node_id: 'test-pack-id',
      version: '1.0.0',
      status: 'NodeVersionStatusActive',
    }
    const requestedVersions = () =>
      mockRegistryService.getPackByVersion.mock.calls.map(
        ([nodeId, versionId]) => `${nodeId}@${versionId}`,
      )

    it('requests each pack version once and serves repeats from the cache', async () => {
      mockRegistryService.getPackByVersion.mockResolvedValue(packVersion)
      const store = useComfyRegistryStore()

      await store.getPackByVersion.call({
        nodeId: 'test-pack-id',
        versionId: '1.0.0',
      })
      const repeated = await store.getPackByVersion.call({
        nodeId: 'test-pack-id',
        versionId: '1.0.0',
      })
      await store.getPackByVersion.call({
        nodeId: 'test-pack-id',
        versionId: '1.1.0',
      })

      expect(repeated).toEqual(packVersion)
      expect(requestedVersions()).toEqual([
        'test-pack-id@1.0.0',
        'test-pack-id@1.1.0',
      ])
    })

    it('requests the version again after clearCache', async () => {
      mockRegistryService.getPackByVersion.mockResolvedValue(packVersion)
      const store = useComfyRegistryStore()
      const path = { nodeId: 'test-pack-id', versionId: '1.0.0' }

      await store.getPackByVersion.call(path)
      store.clearCache()
      await store.getPackByVersion.call(path)

      expect(requestedVersions()).toEqual([
        'test-pack-id@1.0.0',
        'test-pack-id@1.0.0',
      ])
    })

    it('aborts an in-flight version request on cancelRequests', () => {
      mockRegistryService.getPackByVersion.mockReturnValue(
        new Promise(() => {}),
      )
      const store = useComfyRegistryStore()

      void store.getPackByVersion.call({
        nodeId: 'test-pack-id',
        versionId: '1.0.0',
      })
      store.cancelRequests()

      const [, , signal] = mockRegistryService.getPackByVersion.mock.calls[0]
      expect(signal).toBeInstanceOf(AbortSignal)
      expect(signal.aborted).toBe(true)
    })
  })

  describe('inferPackFromNodeName', () => {
    it('should fetch a pack by comfy node name', async () => {
      const store = useComfyRegistryStore()
      const nodeName = 'KSampler'

      const result = await store.inferPackFromNodeName.call(nodeName)

      expect(result).toEqual(mockNodePack)
      expect(mockRegistryService.inferPackFromNodeName).toHaveBeenCalledWith(
        nodeName,
        expect.any(Object), // abort signal
      )
    })

    it('should cache results', async () => {
      const store = useComfyRegistryStore()
      const nodeName = 'KSampler'

      // First call
      const result1 = await store.inferPackFromNodeName.call(nodeName)
      expect(mockRegistryService.inferPackFromNodeName).toHaveBeenCalledTimes(1)

      // Second call - should use cache
      const result2 = await store.inferPackFromNodeName.call(nodeName)
      expect(mockRegistryService.inferPackFromNodeName).toHaveBeenCalledTimes(1)
      expect(result2).toEqual(result1)
    })

    it('should handle null results when node is not found', async () => {
      mockRegistryService.inferPackFromNodeName.mockResolvedValueOnce(null)

      const store = useComfyRegistryStore()
      const result = await store.inferPackFromNodeName.call('NonExistentNode')

      expect(result).toBeNull()
    })

    it('should clear cache when clearCache is called', async () => {
      const store = useComfyRegistryStore()
      const nodeName = 'KSampler'

      // First call to populate cache
      await store.inferPackFromNodeName.call(nodeName)
      expect(mockRegistryService.inferPackFromNodeName).toHaveBeenCalledTimes(1)

      // Clear cache
      store.clearCache()

      // Call again - should hit the service again
      await store.inferPackFromNodeName.call(nodeName)
      expect(mockRegistryService.inferPackFromNodeName).toHaveBeenCalledTimes(2)
    })
  })
})
