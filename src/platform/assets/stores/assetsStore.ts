import type { AssetSeedCompletedWsMessage } from '@comfyorg/api-client/executionTypes'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import {
  getAssetCategories,
  getAssetFilename,
  isReservedCategoryTag,
} from '@comfyorg/assets-core/metadata'
import type {
  AssetItem,
  AssetResponse,
  ModelBrowserAsset,
  TagsOperationResult,
} from '@comfyorg/assets-core/schema'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useAsyncState, useEventListener, whenever } from '@vueuse/core'
import { delay, difference, uniqBy } from 'es-toolkit'
import { defineStore } from 'pinia'
import {
  computed,
  effectScope,
  onScopeDispose,
  reactive,
  ref,
  shallowReactive,
  toValue,
  watch,
} from 'vue'
import type { EffectScope } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { t } from '@/i18n'
import {
  mapInputFileToAssetItem,
  unflattenOutputAssets,
} from '@/platform/assets/adapters/outputAssetMappers'
import { mapResolvedHistoryAssetItems } from '@/platform/assets/adapters/outputAssetResolver'
import { getHistoryOutputSource } from '@/platform/assets/composables/historyOutputRequests'
import {
  useAssetsQuery,
  invalidateAll as invalidateAllQueries,
  loadNewAll,
  refreshAll,
} from '@/platform/assets/composables/useAssetsQuery'
import { useCloudHistoryResolutions } from '@/platform/assets/composables/useCloudHistoryResolutions'
import { useJobOutputHistory } from '@/platform/assets/composables/useJobOutputHistory'
import { assetService } from '@/platform/assets/services/assetService'
import type { AssetPaginationOptions } from '@/platform/assets/services/assetService'
import { useAssetDownloadStore } from '@/platform/assets/stores/assetDownloadStore'
import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import {
  extraNodesListing,
  isLoadVaeModel,
  LOAD_VAE_NODE,
} from '@/platform/assets/utils/loadVaeModels'
import { isCloud } from '@/platform/distribution/types'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { deploymentDownloads } from '@/platform/workspace/stores/deploymentLibraryModelsStore'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'
import { useModelToNodeStore } from '@/stores/modelToNodeStore'
import { WrappedList } from '@/utils/pagedList'
import type { PagedList } from '@/utils/pagedList'
import { isAbortError } from '@/utils/typeGuardUtil'

const INPUT_COPY_PREFIXES = [
  'comfy.bboxes.background',
  'comfy.compare.',
  'comfy.crop.input',
  'rgthree.compare.',
]

export function withoutInputCopies(assets: readonly AssetItem[]): AssetItem[] {
  return assets.filter(
    (asset) =>
      !asset.tags.includes('temp') ||
      !INPUT_COPY_PREFIXES.some((prefix) => asset.name.startsWith(prefix)),
  )
}

/**
 * Fetch input files from the internal API (OSS version)
 */
async function fetchInputFilesFromAPI(): Promise<AssetItem[]> {
  const response = await fetch(api.internalURL('/files/input'), {
    headers: {
      'Comfy-User': api.user,
    },
  })

  if (!response.ok) {
    throw new Error('Failed to fetch input files')
  }

  const filenames: string[] = await response.json()
  return filenames.map((name, index) =>
    mapInputFileToAssetItem(name, index, 'input'),
  )
}

const MAX_OUTPUT_LOOKUP_PAGES = 20

export const useAssetsStore = defineStore('assets', () => {
  const assetDownloadStore = useAssetDownloadStore()
  const modelToNodeStore = useModelToNodeStore()
  const { flags } = useFeatureFlags()
  const workspaceStore = useTeamWorkspaceStore()
  const toast = useToast()

  // Track assets currently being deleted (for loading overlay)
  const deletingAssetIds = shallowReactive(new Set<string>())

  const setAssetDeleting = (assetId: string, isDeleting: boolean) => {
    if (isDeleting) {
      deletingAssetIds.add(assetId)
    } else {
      deletingAssetIds.delete(assetId)
    }
  }

  const isAssetDeleting = (assetId: string): boolean => {
    return deletingAssetIds.has(assetId)
  }

  const fetchInputFiles = fetchInputFilesFromAPI

  const {
    state: rawInputAssets,
    isLoading: inputLoading,
    execute: executeUpdateInputs,
  } = useAsyncState(fetchInputFiles, [], {
    immediate: false,
    resetOnExecute: false,
    onError: (err) => {
      if (!isAbortError(err)) {
        console.error('Error fetching input assets:', err)
      }
    },
  })

  const historyInputs: PagedList<AssetItem> = {
    hasMore: false,
    invalidate: async () => {
      await executeUpdateInputs()
    },
    isLoading: inputLoading,
    items: rawInputAssets,
    loadMore: async () => false,
    loadNew: async () => undefined,
  }

  function useHistoryAssets(): [PagedList<AssetItem>, PagedList<AssetItem>] {
    const history = useJobOutputHistory()
    if (!isCloud) {
      const mapped = new WeakMap<
        AssetItem,
        {
          outputs: AugmentedResultItem[]
          assets: AssetItem[]
        }
      >()
      watch(
        () => toValue(history.items),
        (items) => {
          for (const asset of items) {
            const metadata = getOutputAssetMetadata(asset.user_metadata)
            const source = metadata && getHistoryOutputSource(metadata)
            if (source && !source.outputs.value) void source.load(true)
          }
        },
        { immediate: true },
      )
      onScopeDispose(() => {
        for (const asset of toValue(history.items)) {
          const metadata = getOutputAssetMetadata(asset.user_metadata)
          if (metadata) getHistoryOutputSource(metadata)?.cancelPrefetch()
        }
      })
      return [
        history,
        new WrappedList(history, (items) =>
          items.flatMap((asset) => {
            const metadata = getOutputAssetMetadata(asset.user_metadata)
            const outputs =
              metadata && getHistoryOutputSource(metadata)?.outputs.value
            if (!metadata || !outputs) return [asset]
            const cached = mapped.get(asset)
            if (cached?.outputs === outputs) return cached.assets
            const children = mapResolvedHistoryAssetItems(
              asset,
              metadata,
              outputs,
            )
            mapped.set(asset, { outputs, assets: children })
            return children
          }),
        ),
      ]
    }
    const resolvedAssetsCache = useCloudHistoryResolutions(history)
    const flatOutputs = new WrappedList(history, (items) =>
      items.flatMap((asset) => {
        const jobId = getOutputAssetMetadata(asset.user_metadata)?.jobId
        if (!jobId) return [asset]
        return resolvedAssetsCache.value[jobId] ?? [asset]
      }),
    )
    return [history, flatOutputs]
  }

  const inputAssets = ref<PagedList<AssetItem>>(undefined!)
  const outputAssets = ref<PagedList<AssetItem>>(undefined!)
  const flatOutputAssets = ref<PagedList<AssetItem>>(undefined!)
  const allAssets = ref<PagedList<AssetItem>>(undefined!)
  let assetsScope: EffectScope | undefined
  onScopeDispose(() => assetsScope?.stop())
  watch(
    () => flags.assetsEnabled,
    (isAssets) => {
      assetsScope?.stop()
      assetsScope = effectScope()
      assetsScope.run(() => {
        if (isAssets) {
          inputAssets.value = useAssetsQuery({ tags_any: ['input'] })
          flatOutputAssets.value = new WrappedList(
            useAssetsQuery({ tags_any: ['output', 'temp'] }),
            withoutInputCopies,
          )
          outputAssets.value = new WrappedList(
            flatOutputAssets.value,
            unflattenOutputAssets,
          )
          allAssets.value = new WrappedList(
            useAssetsQuery({ tags_any: ['input', 'output', 'temp'] }),
            withoutInputCopies,
          )
        } else {
          inputAssets.value = historyInputs
          ;[outputAssets.value, flatOutputAssets.value] = useHistoryAssets()
          allAssets.value = new WrappedList(
            flatOutputAssets.value,
            (outputItems) => [...toValue(historyInputs.items), ...outputItems],
          )
          void executeUpdateInputs()
        }
      })
    },
    { immediate: true },
  )

  async function loadOutputAsset(assetId: string): Promise<boolean> {
    const assets = outputAssets.value
    const hasAsset = () =>
      toValue(assets.items).some(({ id }) => id === assetId)

    let pagesLoaded = 0
    while (
      !hasAsset() &&
      toValue(assets.hasMore) &&
      pagesLoaded++ < MAX_OUTPUT_LOOKUP_PAGES
    ) {
      if (!(await assets.loadMore())) break
    }
    return hasAsset()
  }

  async function invalidateAll(): Promise<void> {
    if (flags.assetsEnabled) return invalidateAllQueries()
    await outputAssets.value.invalidate()
    await inputAssets.value.invalidate()
  }

  useEventListener(
    api,
    'assets.seed.completed',
    async ({ detail }: CustomEvent<AssetSeedCompletedWsMessage>) => {
      if (detail.phase !== 'fast')
        return flags.assetsEnabled ? refreshAll() : invalidateAll()
      if (flags.assetsEnabled) {
        if (detail.created) await loadNewAll()
        return
      }
      if (detail.created) {
        await outputAssets.value.loadNew()
        await inputAssets.value.loadNew()
      }
    },
  )

  /**
   * Map of asset hash filename to asset item for O(1) lookup
   * Cloud assets use hash for the hash-based filename
   */
  const inputAssetsByFilename = computed(() => {
    const map = new Map<string, AssetItem>()
    for (const asset of toValue(inputAssets.value.items)) {
      const hash = asset.hash
      if (hash) {
        map.set(hash, asset)
      }
    }
    return map
  })

  /**
   * @param filename Hash-based filename (e.g., "72e786ff...efb7.png")
   * @returns Human-readable asset name or original filename if not found
   */
  function getInputName(filename: string): string {
    return inputAssetsByFilename.value.get(filename)?.name ?? filename
  }

  const MODEL_BATCH_SIZE = 500

  // Defensive backstop against a server that never signals exhaustion (e.g.
  // emits an unbounded stream of unique cursors). At MODEL_BATCH_SIZE per
  // batch this caps a single walk at 500k assets — far beyond any real
  // category — so it only ever trips on pathological pagination.
  const MAX_PAGINATION_BATCHES = 1000

  interface ModelPaginationState {
    assets: Map<string, AssetItem>
    /**
     * Count of assets fetched so far. Only drives the request `offset` when
     * the backend is cursor-less (no `next_cursor` in responses).
     */
    offset: number
    /**
     * Keyset cursor from the latest response's `next_cursor`. When set,
     * subsequent batches resume with `after` instead of `offset`.
     */
    nextCursor?: string
    hasMore: boolean
    isLoading: boolean
    error?: Error
  }

  interface ModelRefreshOptions {
    restart?: boolean
  }

  /**
   * Model assets cached by category (e.g., 'checkpoints', 'loras')
   * Multiple node types sharing the same category share the same cache entry.
   * Public API accepts nodeType for backwards compatibility but translates
   * to category internally using modelToNodeStore.getCategoryForNodeType().
   *
   * Runs on every distribution; whether anything fetches through it is
   * decided by consumers via `assetService.isWidgetAssetPickerEnabled()`,
   * which hard-gates widget surfaces to cloud.
   */
  const getModelState = () => {
    const libraryCategory = 'library:models'
    const modelStateByCategory = ref(new Map<string, ModelPaginationState>())

    function includesLibrary(): boolean {
      return (
        isCloud &&
        flags.runtimeLibraryModelsEnabled &&
        !!workspaceStore.workspaceId &&
        !!useDeploymentPickStore().bootDeployment
      )
    }

    const mergedAssets = computed<ModelBrowserAsset[]>(() => {
      const release = Array.from(
        modelStateByCategory.value.get('tag:models')?.assets.values() ?? [],
      )
      const library = Array.from(
        modelStateByCategory.value.get(libraryCategory)?.assets.values() ?? [],
      ).sort(
        (a, b) =>
          Date.parse(b.created_at) - Date.parse(a.created_at) ||
          (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
      )
      const keyFor = (category: string, asset: AssetItem) =>
        JSON.stringify([category, asset.loader_path ?? getAssetFilename(asset)])
      const releaseKeys = new Set(
        release.flatMap((asset) =>
          getAssetCategories(asset, flags.supportsModelTypeTags).map(
            (category) => keyFor(category, asset),
          ),
        ),
      )
      const releaseIds = new Set(release.map((asset) => asset.id))
      const libraryKeys = new Set<string>()
      const visibleLibrary = library.flatMap((asset): ModelBrowserAsset[] => {
        if (releaseIds.has(asset.id)) return []
        const filename = asset.loader_path ?? getAssetFilename(asset)
        const categories = getAssetCategories(
          asset,
          flags.supportsModelTypeTags,
        )
        const browserCategories = categories.filter((category) => {
          const key = keyFor(category, asset)
          return (
            deploymentDownloads(category, filename) &&
            !releaseKeys.has(key) &&
            !libraryKeys.has(key)
          )
        })
        if (browserCategories.length === 0) return []
        browserCategories.forEach((category) =>
          libraryKeys.add(keyFor(category, asset)),
        )
        return [
          {
            ...asset,
            isWorkspaceLibrary: true,
            ...(browserCategories.length < categories.length
              ? { browserCategories }
              : {}),
          },
        ]
      })
      return [...release, ...visibleLibrary]
    })

    const assetsArrayCache = new Map<
      string,
      { source: Map<string, AssetItem>; array: AssetItem[] }
    >()

    const pendingRequestByCategory = new Map<string, ModelPaginationState>()
    const pendingPromiseByCategory = new Map<string, Promise<void>>()
    const abortByCategory = new Map<string, AbortController>()
    const replacementBySupersededFetch = new WeakMap<
      AbortController,
      Promise<void>
    >()

    watch(
      [
        () => workspaceStore.workspaceId,
        () => workspaceStore.identityGeneration,
        () => currentProjectId(),
      ],
      () => {
        for (const controller of abortByCategory.values()) controller.abort()
        abortByCategory.clear()
        pendingRequestByCategory.clear()
        pendingPromiseByCategory.clear()
        assetsArrayCache.clear()
        modelStateByCategory.value.clear()
      },
      { flush: 'sync' },
    )

    watch(
      () => flags.runtimeLibraryModelsEnabled,
      () => invalidateCategory(libraryCategory),
      { flush: 'sync' },
    )

    function createState(
      existingAssets?: Map<string, AssetItem>,
    ): ModelPaginationState {
      const assets = new Map(existingAssets)
      return reactive({
        assets,
        offset: 0,
        nextCursor: undefined,
        hasMore: true,
        isLoading: true,
      })
    }

    function isStale(category: string, state: ModelPaginationState): boolean {
      const committed = modelStateByCategory.value.get(category)
      const pending = pendingRequestByCategory.get(category)
      return committed !== state && pending !== state
    }

    const EMPTY_ASSETS: AssetItem[] = []

    /**
     * Resolve a key to a category. Handles both nodeType and tag:xxx formats.
     * @param key Either a nodeType (e.g., 'CheckpointLoaderSimple') or tag key (e.g., 'tag:models')
     * @returns The category or undefined if not resolvable
     */
    function resolveCategory(key: string): string | undefined {
      if (key.startsWith('tag:')) {
        return key
      }
      if (key === libraryCategory) return key
      return modelToNodeStore.getCategoryForNodeType(key)
    }

    /**
     * Get assets by nodeType or tag key.
     * Translates nodeType to category internally for cache lookup.
     * @param key Either a nodeType (e.g., 'CheckpointLoaderSimple') or tag key (e.g., 'tag:models')
     */
    function getAssets(key: string): ModelBrowserAsset[] {
      return key === 'tag:models' && includesLibrary()
        ? mergedAssets.value
        : getCachedAssets(key)
    }

    function getCachedAssets(key: string): AssetItem[] {
      const category = resolveCategory(key)
      if (!category) return EMPTY_ASSETS

      const state = modelStateByCategory.value.get(category)
      const assetsMap = state?.assets
      if (!assetsMap) return EMPTY_ASSETS

      const cached = assetsArrayCache.get(category)
      if (cached && cached.source === assetsMap) {
        return cached.array
      }

      const array = Array.from(assetsMap.values())
      assetsArrayCache.set(category, { source: assetsMap, array })
      return array
    }

    function sourceCategories(category: string): string[] {
      return category === 'tag:models' && includesLibrary()
        ? [category, libraryCategory]
        : [category]
    }

    function isLoading(key: string): boolean {
      const category = resolveCategory(key)
      if (!category) return false
      return sourceCategories(category).some(
        (source) => modelStateByCategory.value.get(source)?.isLoading ?? false,
      )
    }

    function getError(key: string): Error | undefined {
      const category = resolveCategory(key)
      if (!category) return undefined
      return sourceCategories(category)
        .map((source) => modelStateByCategory.value.get(source)?.error)
        .find((error) => error !== undefined)
    }

    function hasMore(key: string): boolean {
      const category = resolveCategory(key)
      if (!category) return false
      return sourceCategories(category).some(
        (source) => modelStateByCategory.value.get(source)?.hasMore ?? false,
      )
    }

    function hasAssetKey(key: string): boolean {
      const category = resolveCategory(key)
      if (!category) return false
      return modelStateByCategory.value.has(category)
    }

    /**
     * Check if a category exists in the cache.
     * Checks both direct category keys and tag-prefixed keys.
     * @param category The category to check (e.g., 'checkpoints', 'loras')
     */
    function hasCategory(category: string): boolean {
      return (
        modelStateByCategory.value.has(category) ||
        modelStateByCategory.value.has(`tag:${category}`)
      )
    }

    async function updateModelsForCategory(
      category: string,
      fetcher: (options: AssetPaginationOptions) => Promise<AssetResponse>,
      { restart = false }: ModelRefreshOptions = {},
      accepts: (asset: AssetItem) => boolean = () => true,
    ): Promise<void> {
      if (!restart && pendingPromiseByCategory.has(category)) {
        return pendingPromiseByCategory.get(category)!
      }

      const existingState = modelStateByCategory.value.get(category)
      const state = createState(existingState?.assets)

      const supersededFetch = abortByCategory.get(category)
      supersededFetch?.abort()
      const controller = new AbortController()
      abortByCategory.set(category, controller)

      const seenIds = new Set<string>()

      const hasExistingData = existingState?.isLoading === false
      pendingRequestByCategory.set(category, state)
      if (!hasExistingData) {
        modelStateByCategory.value.set(category, state)
      }

      async function loadBatches(): Promise<void> {
        let isFirstBatch = true
        let walkCompleted = false
        const seenCursors = new Set<string>()
        let batchCount = 0
        while (state.hasMore) {
          if (batchCount++ >= MAX_PAGINATION_BATCHES) {
            state.hasMore = false
            break
          }
          try {
            const after = state.nextCursor
            const response = await fetcher(
              after !== undefined
                ? {
                    limit: MODEL_BATCH_SIZE,
                    after,
                    signal: controller.signal,
                  }
                : {
                    limit: MODEL_BATCH_SIZE,
                    offset: state.offset,
                    signal: controller.signal,
                  },
            )

            if (controller.signal.aborted || isStale(category, state)) return

            const newAssets = response.assets

            if (isFirstBatch) {
              assetsArrayCache.delete(category)
              if (hasExistingData) {
                pendingRequestByCategory.delete(category)
                modelStateByCategory.value.set(category, state)
              }
            }

            for (const asset of newAssets) {
              if (!accepts(asset)) continue
              seenIds.add(asset.id)
              state.assets.set(asset.id, asset)
            }
            state.assets = new Map(state.assets)

            state.offset += newAssets.length

            if (!response.has_more) {
              state.hasMore = false
              walkCompleted = true
            } else if (newAssets.length === 0) {
              state.hasMore = false
            } else if (response.next_cursor !== undefined) {
              if (seenCursors.has(response.next_cursor)) {
                state.hasMore = false
              } else {
                seenCursors.add(response.next_cursor)
                state.nextCursor = response.next_cursor
              }
            } else {
              state.nextCursor = undefined
              if (newAssets.length < MODEL_BATCH_SIZE) {
                state.hasMore = false
                walkCompleted = true
              }
            }

            if (isFirstBatch) {
              state.isLoading = false
              isFirstBatch = false
            }

            if (state.hasMore) {
              await delay(50, { signal: controller.signal })
            }
          } catch (err) {
            if (controller.signal.aborted) {
              if (isFirstBatch) state.isLoading = false
              return
            }
            if (isStale(category, state)) return
            console.error(`Error loading batch for ${category}:`, err)

            if (category === libraryCategory) {
              reportError(err, {
                surface: 'assets',
                errorType: 'error_loading_workspace_library_models',
              })
            }
            state.error = err instanceof Error ? err : new Error(String(err))
            state.hasMore = false
            state.isLoading = false
            const committed = modelStateByCategory.value.get(category)
            if (committed && committed !== state) {
              committed.error = state.error
            }
            if (pendingRequestByCategory.get(category) === state) {
              pendingRequestByCategory.delete(category)
            }

            return
          }
        }

        if (walkCompleted) {
          const staleIds = [...state.assets.keys()].filter(
            (id) => !seenIds.has(id),
          )
          for (const id of staleIds) {
            state.assets.delete(id)
          }
        }
        assetsArrayCache.delete(category)
        if (pendingRequestByCategory.get(category) === state) {
          pendingRequestByCategory.delete(category)
        }
      }

      const promise = loadBatches().then(() =>
        replacementBySupersededFetch.get(controller),
      )
      if (supersededFetch) {
        replacementBySupersededFetch.set(supersededFetch, promise)
      }
      pendingPromiseByCategory.set(category, promise)
      try {
        await promise
      } finally {
        if (pendingPromiseByCategory.get(category) === promise) {
          pendingPromiseByCategory.delete(category)
        }
        if (abortByCategory.get(category) === controller) {
          abortByCategory.delete(category)
        }
      }
    }

    /**
     * Fetch and cache model assets for a specific node type.
     * Translates nodeType to category internally - multiple node types
     * sharing the same category will share the same cache entry.
     * @param nodeType The node type to fetch assets for (e.g., 'CheckpointLoaderSimple')
     * @param options.restart Supersede an in-flight fetch instead of joining it
     */
    async function updateModelsForNodeType(
      nodeType: string,
      options?: ModelRefreshOptions,
    ): Promise<void> {
      const category = modelToNodeStore.getCategoryForNodeType(nodeType)
      if (!category) return

      await updateModelsForCategory(
        category,
        (opts) => assetService.getAssetsPageForNodeType(nodeType, opts),
        options,
        nodeType === LOAD_VAE_NODE ? isLoadVaeModel : undefined,
      )
    }

    /**
     * Fetch and cache model assets for a specific tag
     * @param tag The tag to fetch assets for (e.g., 'models')
     * @param options.restart Supersede an in-flight fetch instead of joining it
     */
    async function updateModelsForTag(
      tag: string,
      options?: ModelRefreshOptions,
    ): Promise<void> {
      const category = `tag:${tag}`
      await Promise.all(
        sourceCategories(category).map((source) =>
          updateModelsForCategory(
            source,
            source === libraryCategory
              ? (opts) => assetService.getWorkspaceLibraryAssetsPage(opts)
              : (opts) => assetService.getAssetsPageByTag(tag, true, opts),
            options,
          ),
        ),
      )
    }

    /**
     * Invalidate the cache for a specific category.
     * Forces a refetch on next access.
     * @param category The category to invalidate (e.g., 'checkpoints', 'loras')
     */
    function invalidateCategory(category: string): void {
      if (category === 'tag:models') invalidateCategory(libraryCategory)
      abortByCategory.get(category)?.abort()
      abortByCategory.delete(category)
      modelStateByCategory.value.delete(category)
      assetsArrayCache.delete(category)
      pendingRequestByCategory.delete(category)
      pendingPromiseByCategory.delete(category)
    }

    /**
     * Optimistically update an asset in the cache
     * @param assetId The asset ID to update
     * @param updates Partial asset data to merge
     * @param cacheKey Optional cache key to target (nodeType or 'tag:xxx')
     */
    function updateAssetInCache(
      assetId: string,
      updates: Partial<AssetItem>,
      cacheKey?: string,
    ) {
      const category = cacheKey ? resolveCategory(cacheKey) : undefined
      if (cacheKey && !category) return

      const categoriesToCheck = category
        ? sourceCategories(category)
        : Array.from(modelStateByCategory.value.keys())

      for (const cat of categoriesToCheck) {
        const state = modelStateByCategory.value.get(cat)
        if (!state?.assets) continue

        const existingAsset = state.assets.get(assetId)
        if (existingAsset) {
          const updatedAsset = { ...existingAsset, ...updates }
          state.assets.set(assetId, updatedAsset)
          assetsArrayCache.delete(cat)
          if (cacheKey) return
        }
      }
    }

    async function updateAssetMetadata(
      asset: AssetItem,
      userMetadata: Record<string, unknown>,
      cacheKey?: string,
    ) {
      const originalMetadata = asset.user_metadata
      updateAssetInCache(asset.id, { user_metadata: userMetadata }, cacheKey)

      try {
        const updatedAsset = await assetService.updateAsset(asset.id, {
          user_metadata: userMetadata,
        })
        updateAssetInCache(asset.id, updatedAsset, cacheKey)
        return true
      } catch (error) {
        reportError(error, {
          surface: 'assets',
          errorType: 'error_updating_asset_metadata',
        })
        toast.error(t('assetBrowser.modelInfo.saveFailed'))
        updateAssetInCache(
          asset.id,
          { user_metadata: originalMetadata },
          cacheKey,
        )
        return false
      }
    }

    /**
     * Update asset tags using add/remove endpoints
     * @param asset The asset to update (used to read current tags)
     * @param newTags The desired tags array
     * @param cacheKey Optional cache key to target for optimistic update
     */
    /** The newest tag edit per asset; an older edit's late responses are dropped. */
    const latestTagEditByAsset = new Map<string, symbol>()

    async function updateAssetTags(
      asset: AssetItem,
      newTags: string[],
      cacheKey?: string,
    ) {
      const edit = Symbol(asset.id)
      const isLatestEdit = () => latestTagEditByAsset.get(asset.id) === edit
      const originalTags = asset.tags
      const tagsToAdd = difference(newTags, originalTags)
      const tagsToRemove = difference(originalTags, newTags).filter(
        (tag) => !isReservedCategoryTag(tag),
      )

      if (tagsToAdd.length === 0 && tagsToRemove.length === 0) return

      latestTagEditByAsset.set(asset.id, edit)
      updateAssetInCache(
        asset.id,
        { tags: difference(originalTags, tagsToRemove).concat(tagsToAdd) },
        cacheKey,
      )

      let removedTagsOnServer: string[] = []
      try {
        let removeResult: TagsOperationResult | undefined
        if (tagsToRemove.length > 0) {
          removeResult = await assetService.removeAssetTags(
            asset.id,
            tagsToRemove,
          )
          removedTagsOnServer = removeResult.removed ?? tagsToRemove
        }

        const addResult =
          tagsToAdd.length > 0
            ? await assetService.addAssetTags(asset.id, tagsToAdd)
            : undefined

        const finalTags = (addResult ?? removeResult)?.total_tags
        if (finalTags && isLatestEdit()) {
          updateAssetInCache(asset.id, { tags: finalTags }, cacheKey)
        }
      } catch (error) {
        reportError(error, {
          surface: 'assets',
          errorType: 'error_updating_asset_tags',
        })
        toast.error(t('assetBrowser.modelInfo.saveFailed'))
        if (isLatestEdit()) {
          updateAssetInCache(asset.id, { tags: originalTags }, cacheKey)
        }

        if (removedTagsOnServer.length > 0) {
          await restoreRemovedTags(
            asset.id,
            removedTagsOnServer,
            cacheKey,
            isLatestEdit,
          )
        }
      }
    }

    /**
     * Re-adds tags a partly failed edit already removed on the server, so the
     * cache and server converge. Falls back to invalidating every cache that
     * holds the asset when the restore fails too.
     */
    async function restoreRemovedTags(
      assetId: string,
      removedTags: string[],
      cacheKey: string | undefined,
      isLatestEdit: () => boolean,
    ) {
      try {
        const restored = await assetService.addAssetTags(assetId, removedTags)
        if (isLatestEdit()) {
          updateAssetInCache(assetId, { tags: restored.total_tags }, cacheKey)
        }
      } catch (compensationError) {
        console.error(
          'Failed to restore tags after partial failure; invalidating cache to force refetch:',
          compensationError,
        )
        const categoriesToInvalidate = new Set<string>()
        const resolved = cacheKey ? resolveCategory(cacheKey) : undefined
        if (resolved) {
          categoriesToInvalidate.add(resolved)
        }
        for (const [category, state] of modelStateByCategory.value.entries()) {
          if (state.assets.has(assetId)) {
            categoriesToInvalidate.add(category)
          }
        }
        for (const category of categoriesToInvalidate) {
          invalidateCategory(category)
        }
      }
    }

    /**
     * Invalidate model caches for a given category (e.g., 'checkpoints', 'loras')
     * Clears the category cache and tag-based caches so next access triggers refetch
     * @param category The model category to invalidate (e.g., 'checkpoints')
     */
    function invalidateModelsForCategory(category: string): void {
      invalidateCategory(category)
      invalidateCategory(`tag:${category}`)
      invalidateCategory('tag:models')
    }

    return {
      getAssets,
      isLoading,
      getError,
      hasMore,
      hasAssetKey,
      hasCategory,
      updateModelsForNodeType,
      updateModelsForTag,
      invalidateCategory,
      updateAssetMetadata,
      updateAssetTags,
      invalidateModelsForCategory,
    }
  }

  const {
    getAssets,
    isLoading: isModelLoading,
    getError,
    hasMore,
    hasAssetKey,
    hasCategory,
    updateModelsForNodeType,
    updateModelsForTag,
    invalidateCategory,
    updateAssetMetadata,
    updateAssetTags,
    invalidateModelsForCategory,
  } = getModelState()

  // Watch for completed downloads and refresh model caches
  whenever(
    () => assetDownloadStore.lastCompletedDownload,
    async (latestDownload) => {
      const { modelType } = latestDownload

      const providers = modelToNodeStore
        .getAllNodeProviders(modelType)
        .filter((provider) => provider.nodeDef.name)

      const firstProviderOfEachCategory = new Set(
        uniqBy(providers, (provider) =>
          modelToNodeStore.getCategoryForNodeType(provider.nodeDef.name),
        ),
      )
      const nodeTypeUpdates = providers.map((provider) =>
        updateModelsForNodeType(provider.nodeDef.name, {
          restart: firstProviderOfEachCategory.has(provider),
        }).then(() => provider.nodeDef.name),
      )

      const extraNodeUpdates = extraNodesListing(modelType).map((nodeType) =>
        updateModelsForNodeType(nodeType, { restart: true }).then(
          () => nodeType,
        ),
      )

      const tagUpdates = [
        updateModelsForTag(modelType, { restart: true }),
        updateModelsForTag('models', { restart: true }),
      ]

      const results = await Promise.allSettled([
        ...nodeTypeUpdates,
        ...extraNodeUpdates,
        ...tagUpdates,
      ])

      for (const result of results) {
        if (result.status === 'rejected') {
          console.error(
            `Failed to refresh model cache for provider: ${result.reason}`,
          )
        }
      }
    },
  )

  return {
    // States
    allAssets,
    flatOutputAssets,
    inputAssets,
    outputAssets,
    invalidateAll,
    loadOutputAsset,

    // Deletion tracking
    deletingAssetIds,
    setAssetDeleting,
    isAssetDeleting,

    // Input mapping helpers
    inputAssetsByFilename,
    getInputName,

    // Model assets - accessors
    getAssets,
    isModelLoading,
    getError,
    hasMore,
    hasAssetKey,
    hasCategory,

    // Model assets - actions
    updateModelsForNodeType,
    updateModelsForTag,
    invalidateCategory,
    updateAssetMetadata,
    updateAssetTags,
    invalidateModelsForCategory,
  }
})
