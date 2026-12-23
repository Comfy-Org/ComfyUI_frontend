import {
  getAssetCategories,
  getAssetFilename,
  isModelTypeCovered,
  MODELS_TAG,
  MISSING_TAG,
} from '@comfyorg/assets-core/metadata'
import {
  assetFilenameSchema,
  assetItemSchema,
  assetResponseSchema,
  assetUpdatedSchema,
  asyncUploadResponseSchema,
  tagsOperationResultSchema,
} from '@comfyorg/assets-core/schema'
import type {
  AssetId,
  AssetItem,
  AssetMetadata,
  AssetResponse,
  AssetUpdated,
  AssetUpdatePayload,
  AsyncUploadResponse,
  ModelFile,
  TagsOperationResult,
} from '@comfyorg/assets-core/schema'
import type {
  ImportPublishedAssetsRequest,
  ListAssetsData,
} from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { partition, uniq } from 'es-toolkit'
import { z } from 'zod'
import { fromZodError } from 'zod-validation-error'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { st } from '@/i18n'
import { ASSETS_SEED_FAST_COMPLETE_EVENT } from '@/platform/assets/constants/assetEvents'
import { cappedTotalParams } from '@/platform/assets/utils/cappedTotalParams'
import { isSignedOutPreview } from '@/platform/cloud/signedOutPreview/signedOutPreview'
import { isCloud } from '@/platform/distribution/types'
import { parseErrorResponse } from '@/platform/remote/comfyui/errors'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { api } from '@/scripts/api'
import { useModelToNodeStore } from '@/stores/modelToNodeStore'

export interface PaginationOptions {
  limit?: number
  offset?: number
}

export interface AssetPaginationOptions extends PaginationOptions {
  /**
   * Opaque keyset cursor from a prior response's `next_cursor`. When set, the
   * server resumes after that cursor and `offset` is ignored.
   */
  after?: string
  signal?: AbortSignal
}

type AssetUpdateResult =
  | { kind: 'updated'; asset: AssetUpdated }
  | { kind: 'failed'; serverState: 'unchanged' | 'unknown' }

export interface WorkspaceLibraryModels {
  names: string[]
  blocked: string[]
}

interface AssetRequestOptions extends PaginationOptions {
  includeTags: string[]
  excludeTags?: string[]
  includePublic?: boolean
  workspaceLibrary?: boolean
  after?: string
  signal?: AbortSignal
}

interface AssetExportOptions {
  job_ids?: string[]
  asset_ids?: AssetId[]
  naming_strategy?:
    | 'group_by_job_id'
    | 'group_by_job_time'
    | 'preserve'
    | 'asset_id'
  job_asset_name_filters?: Record<string, string[]>
  include_previews?: boolean
}

/**
 * Maps CivitAI validation error codes to localized error messages
 */
function getLocalizedErrorMessage(errorCode: string): string {
  const errorMessages: Record<string, string> = {
    // Validation errors
    FILE_TOO_LARGE: st('assetBrowser.errorFileTooLarge', 'File too large'),
    FORMAT_NOT_ALLOWED: st(
      'assetBrowser.errorFormatNotAllowed',
      'Format not allowed',
    ),
    UNSAFE_PICKLE_SCAN: st(
      'assetBrowser.errorUnsafePickleScan',
      'Unsafe pickle scan',
    ),
    UNSAFE_VIRUS_SCAN: st(
      'assetBrowser.errorUnsafeVirusScan',
      'Unsafe virus scan',
    ),
    MODEL_TYPE_NOT_SUPPORTED: st(
      'assetBrowser.errorModelTypeNotSupported',
      'Model type not supported',
    ),

    // HTTP 400 - Bad Request
    INVALID_URL: st('assetBrowser.errorInvalidUrl', 'Please provide a URL.'),
    INVALID_URL_FORMAT: st(
      'assetBrowser.errorInvalidUrlFormat',
      'The URL format is invalid. Please check and try again.',
    ),
    UNSUPPORTED_SOURCE: st(
      'assetBrowser.errorUnsupportedSource',
      'This URL is not supported. Only Hugging Face and Civitai URLs are allowed.',
    ),

    // HTTP 401 - Unauthorized
    UNAUTHORIZED: st(
      'assetBrowser.errorUnauthorized',
      'Please sign in to continue.',
    ),

    // HTTP 422 - External Source Errors
    USER_TOKEN_INVALID: st(
      'assetBrowser.errorUserTokenInvalid',
      'Your stored API token is invalid or expired. Please update your token in settings.',
    ),
    USER_TOKEN_ACCESS_DENIED: st(
      'assetBrowser.errorUserTokenAccessDenied',
      'Your API token does not have access to this resource. Please check your token permissions.',
    ),
    UNAUTHORIZED_SOURCE: st(
      'assetBrowser.errorUnauthorizedSource',
      'This resource requires authentication. Please add your API token in settings.',
    ),
    ACCESS_FORBIDDEN: st(
      'assetBrowser.errorAccessForbidden',
      'Access to this resource is forbidden.',
    ),
    RESOURCE_NOT_FOUND: st(
      'assetBrowser.errorResourceNotFound',
      'The file was not found. Please check the URL and try again.',
    ),
    RATE_LIMITED: st(
      'assetBrowser.errorRateLimited',
      'Too many requests. Please try again in a few minutes.',
    ),
    SOURCE_SERVER_ERROR: st(
      'assetBrowser.errorSourceServerError',
      'The source server is experiencing issues. Please try again later.',
    ),
    NETWORK_TIMEOUT: st(
      'assetBrowser.errorNetworkTimeout',
      'Request timed out. Please try again.',
    ),
    CONNECTION_REFUSED: st(
      'assetBrowser.errorConnectionRefused',
      'Unable to connect to the source. Please try again later.',
    ),
    INVALID_HOST: st(
      'assetBrowser.errorInvalidHost',
      'The source URL hostname could not be resolved.',
    ),
    NETWORK_ERROR: st(
      'assetBrowser.errorNetworkError',
      'A network error occurred. Please check your connection and try again.',
    ),
    REQUEST_CANCELLED: st(
      'assetBrowser.errorRequestCancelled',
      'Request was cancelled.',
    ),
    DOWNLOAD_CANCELLED: st(
      'assetBrowser.errorDownloadCancelled',
      'Download was cancelled.',
    ),
    METADATA_FETCH_FAILED: st(
      'assetBrowser.errorMetadataFetchFailed',
      'Failed to fetch file information from the source.',
    ),
    HTTP_ERROR: st(
      'assetBrowser.errorHttpError',
      'An error occurred while fetching metadata.',
    ),

    // HTTP 500 - Internal Server Errors
    SERVICE_UNAVAILABLE: st(
      'assetBrowser.errorServiceUnavailable',
      'Service temporarily unavailable. Please try again later.',
    ),
    INTERNAL_ERROR: st(
      'assetBrowser.errorInternalError',
      'An unexpected error occurred. Please try again.',
    ),
  }
  return (
    errorMessages[errorCode] ||
    st('assetBrowser.errorUnknown', 'Unknown error') ||
    'Unknown error'
  )
}

const ASSETS_ENDPOINT = '/assets'
const ASSETS_SEED_ENDPOINT = '/assets/seed'
const ASSETS_DOWNLOAD_ENDPOINT = '/assets/download'
const ASSETS_EXPORT_ENDPOINT = '/assets/export'
const DEFAULT_LIMIT = 500
// Defensive backstop against a server that never signals exhaustion (e.g. an
// unbounded stream of unique cursors); mirrors assetsStore's walk cap. At
// DEFAULT_LIMIT per page this allows 500k assets per walk, so it only ever
// trips on pathological pagination.
const MAX_PAGINATION_BATCHES = 1000

const DEFAULT_EXCLUDED_ASSET_TAGS = [MISSING_TAG]
const EMPTY_PAGE: AssetResponse = { assets: [], total: 0, has_more: false }

const uploadedAssetResponseSchema = assetItemSchema.extend({
  created_new: z.boolean(),
})

function normalizeAssetTags(tags: string[]): string[] {
  return tags.map((tag) => tag.trim()).filter(Boolean)
}

/**
 * Orders loader paths as subdirectories before files at every level,
 * alphabetical within each group. The asset API returns models in storage
 * order, which would otherwise interleave root-level files with folder
 * contents in the sidebar tree.
 */
function compareLoaderPaths(a: string, b: string): number {
  const aSegments = a.split('/')
  const bSegments = b.split('/')
  const sharedDepth = Math.min(aSegments.length, bSegments.length)
  for (let i = 0; i < sharedDepth; i++) {
    const aIsFile = i === aSegments.length - 1
    const bIsFile = i === bSegments.length - 1
    if (aIsFile !== bIsFile) return aIsFile ? 1 : -1
    const order = aSegments[i].localeCompare(bSegments[i], undefined, {
      numeric: true,
    })
    if (order !== 0) return order
  }
  return 0
}

const WORKSPACE_LIBRARY_PARAM = 'workspace_library' satisfies keyof NonNullable<
  ListAssetsData['query']
>

/**
 * Validates asset response data using Zod schema
 */
function validateAssetResponse(data: unknown): AssetResponse {
  const result = assetResponseSchema.safeParse(data)
  if (result.success) return result.data

  const error = fromZodError(result.error)
  throw new Error(`Invalid asset response against zod schema:\n${error}`)
}

function validateUploadedAssetResponse(
  data: unknown,
): AssetItem & { created_new: boolean } {
  const result = uploadedAssetResponseSchema.safeParse(data)
  if (result.success) {
    return result.data
  }

  console.error('Invalid asset upload response:', fromZodError(result.error))
  throw new Error(
    st(
      'assetBrowser.errorUploadFailed',
      'Failed to upload asset. Please try again.',
    ),
  )
}

/**
 * Private service for asset-related network requests
 * Not exposed globally - used internally by ComfyApi
 */
function createAssetService() {
  const assetChangeListeners = new Set<() => void>()

  /**
   * Model assets bucketed by folder category, built from a single walk of the
   * `models` tag rather than a fetch per category. Shared by the folder list
   * and per-folder listings so the sidebar loads every model in one pass.
   */
  let modelBuckets: Map<string, AssetItem[]> | null = null
  let modelBucketsRequestId = 0
  let pendingModelBuckets: Promise<Map<string, AssetItem[]>> | null = null
  // The supports_model_type_tags value the cached buckets were built under.
  // The flag arrives asynchronously over the websocket handshake, so a cache
  // built before it lands (or surviving a reconnect that flips it) groups tags
  // by the wrong scheme and must be discarded.
  let modelBucketsMode: boolean | null = null

  /**
   * Discards the cached model buckets so the next read re-walks the models
   * tag. Bumping the request id keeps a walk that was already in flight from
   * repopulating the cache with pre-invalidation data.
   */
  function invalidateModelBuckets(): void {
    modelBucketsRequestId++
    modelBuckets = null
    pendingModelBuckets = null
  }

  /**
   * Handles API response with consistent error handling and Zod validation
   */
  async function handleAssetRequest(
    options: AssetRequestOptions,
    context: string,
  ): Promise<AssetResponse> {
    const {
      includeTags,
      excludeTags = DEFAULT_EXCLUDED_ASSET_TAGS,
      limit = DEFAULT_LIMIT,
      offset,
      after,
      includePublic,
      workspaceLibrary,
      signal,
    } = options
    const normalizedIncludeTags = normalizeAssetTags(includeTags)
    const normalizedExcludeTags = normalizeAssetTags(excludeTags)

    const queryParams = new URLSearchParams({
      include_tags: normalizedIncludeTags.join(','),
      limit: limit.toString(),
      ...cappedTotalParams(),
    })
    if (normalizedExcludeTags.length > 0) {
      queryParams.set('exclude_tags', normalizedExcludeTags.join(','))
    }
    if (after !== undefined) {
      queryParams.set('after', after)
    } else if (offset !== undefined && offset > 0) {
      queryParams.set('offset', offset.toString())
    }
    if (includePublic !== undefined) {
      queryParams.set('include_public', includePublic ? 'true' : 'false')
    }
    if (workspaceLibrary) {
      queryParams.set(WORKSPACE_LIBRARY_PARAM, 'true')
    }

    const url = `${ASSETS_ENDPOINT}?${queryParams.toString()}`
    const res = signal
      ? await api.fetchApi(url, { signal })
      : await api.fetchApi(url)
    if (!res.ok) {
      throw new Error(
        `Unable to load ${context}: Server returned ${res.status}. Please try again.`,
      )
    }
    const data = await res.json()
    return validateAssetResponse(data)
  }
  /**
   * Walks every `models`-tagged asset once and buckets each into the folder
   * categories `getAssetCategories` resolves for it. A single asset lands in
   * every category it is tagged with (e.g. a shared-root model in both
   * `checkpoints` and `diffusion_models`); an asset covered by `model_type:`
   * tags is grouped by those alone, so a legacy bare-tag twin left over from a
   * partial re-tagging cannot also cross-list it into another folder. Which
   * folders are actually shown is decided by `/experiment/models`; models with
   * no category tag are dropped with a warning rather than hidden silently.
   */
  async function buildModelBuckets(
    modelTypeMode: boolean,
  ): Promise<Map<string, AssetItem[]>> {
    // Private-only, matching the legacy per-folder listing this walk
    // replaces: the local sidebar never surfaced public/community assets.
    const assets = await getAllAssetsByTag(MODELS_TAG, false)
    const buckets = new Map<string, AssetItem[]>()

    for (const asset of assets) {
      const folders = [...new Set(getAssetCategories(asset, modelTypeMode))]

      if (folders.length === 0) {
        console.warn(
          `Asset ${asset.id} (${asset.name}) is tagged '${MODELS_TAG}' but has no model category; skipping.`,
        )
        continue
      }

      // On loader_path-contract backends a null loader_path marks an
      // unloadable asset (e.g. an orphan): it must not mint a widget value,
      // and `name` is deprecated for path semantics.
      if (modelTypeMode && !asset.loader_path) {
        console.warn(
          `Asset ${asset.id} (${asset.name}) has no loader_path; skipping.`,
        )
        continue
      }

      // The loader value flows into viewMetadata URLs and widget values, so a
      // traversal-shaped path must not pass through even if the backend's own
      // validation ever regresses.
      const loaderValue = asset.loader_path ?? getAssetFilename(asset)
      if (!assetFilenameSchema.safeParse(loaderValue).success) {
        console.warn(
          `Asset ${asset.id} (${asset.name}) has an unsafe loader path ('${loaderValue}'); skipping.`,
        )
        continue
      }

      for (const folder of folders) {
        const bucket = buckets.get(folder)
        if (bucket) bucket.push(asset)
        else buckets.set(folder, [asset])
      }
    }

    for (const bucket of buckets.values()) {
      bucket.sort((a, b) =>
        compareLoaderPaths(
          a.loader_path ?? getAssetFilename(a),
          b.loader_path ?? getAssetFilename(b),
        ),
      )
    }

    return buckets
  }

  /** Returns the memoized model buckets, walking the models tag on first read. */
  async function loadModelBuckets(): Promise<Map<string, AssetItem[]>> {
    const modelTypeMode = useFeatureFlags().flags.supportsModelTypeTags
    // Discard a cache (or in-flight walk) built under a different flag value:
    // the buckets would key tags by the wrong scheme otherwise.
    if (modelBucketsMode !== modelTypeMode) invalidateModelBuckets()
    if (modelBuckets) return modelBuckets
    if (pendingModelBuckets) return pendingModelBuckets

    modelBucketsMode = modelTypeMode
    const requestId = ++modelBucketsRequestId
    const walk = async () => {
      try {
        const buckets = await buildModelBuckets(modelTypeMode)
        if (requestId === modelBucketsRequestId) {
          modelBuckets = buckets
        }
        return buckets
      } finally {
        if (requestId === modelBucketsRequestId) {
          pendingModelBuckets = null
        }
      }
    }

    pendingModelBuckets = walk()
    return pendingModelBuckets
  }

  /**
   * Gets the models in the specified folder from the single models walk.
   * @param folder The folder to list models from, such as 'checkpoints'
   * @returns The list of model filenames within the specified folder
   */
  async function getAssetModels(folder: string): Promise<ModelFile[]> {
    const modelTypeMode = useFeatureFlags().flags.supportsModelTypeTags
    const buckets = await loadModelBuckets()
    const assets =
      buckets.get(folder) ??
      buckets
        .get(folder.split('/')[0])
        ?.filter(
          (asset) =>
            !(modelTypeMode && isModelTypeCovered(asset)) &&
            asset.tags.some(
              (tag) => tag === folder || tag.startsWith(`${folder}/`),
            ),
        )

    return (assets ?? []).map((asset) => ({
      // `loader_path` is the category-relative path the loader widget expects
      // and the source for the sidebar tree. Backends that predate it (bare-tag
      // mode; today's cloud) fall back to the filename metadata — the same
      // value the asset browser serializes — rather than `name`, which is a
      // content hash on cloud.
      name: asset.loader_path ?? getAssetFilename(asset),
      // Asset records carry no root identity, so every model reports root 0.
      // Known limitation on multi-root categories (extra_model_paths.yaml):
      // preview reads target root 0 (wrong file or 404 for secondary-root
      // files), and same-relative-path files in different roots collapse
      // onto one sidebar row. Metadata is unaffected unless relative paths
      // collide (/view_metadata searches roots in order without an index),
      // as are loader widget values; lifting this needs the backend to carry
      // root identity on assets.
      pathIndex: 0,
    }))
  }

  /**
   * Asks the backend to rescan the model roots on disk so newly added files
   * become assets. Fire-and-forget: the scan's fast (insert) phase already
   * writes the category tags and filenames the sidebar needs and is announced
   * by an `assets.seed.fast_complete` websocket event. A 409 means a scan is
   * already running, which will emit the same event, so it is not an error.
   */
  async function seedModelAssets(): Promise<void> {
    const res = await api.fetchApi(ASSETS_SEED_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roots: ['models'] }),
    })
    if (!res.ok && res.status !== 409) {
      throw new Error(
        `Unable to start asset scan: Server returned ${res.status}`,
      )
    }
  }

  /**
   * Subscribes to the backend's scan fast-phase completion broadcast — the
   * moment newly scanned files' tags and loader paths become queryable. The
   * wire-level event name is shared via `ASSETS_SEED_FAST_COMPLETE_EVENT`;
   * consumers receive a callback and an unsubscribe function.
   */
  function onModelsScanned(callback: () => void | Promise<void>): () => void {
    const handler = () => {
      void callback()
    }
    api.addCustomEventListener(ASSETS_SEED_FAST_COMPLETE_EVENT, handler)
    return () => {
      api.removeCustomEventListener(ASSETS_SEED_FAST_COMPLETE_EVENT, handler)
    }
  }

  /**
   * Checks if a widget input should use the asset browser based on both input name and node comfyClass
   *
   * @param nodeType - The ComfyUI node comfyClass (e.g., 'CheckpointLoaderSimple', 'LoraLoader')
   * @param widgetName - The name of the widget to check (e.g., 'ckpt_name')
   * @returns true if this input should use asset browser
   */
  function isAssetBrowserEligible(
    nodeType: string | undefined,
    widgetName: string,
  ): boolean {
    if (!nodeType || !widgetName) return false
    return useModelToNodeStore().isModelWidget(nodeType, widgetName)
  }

  function isWidgetAssetPickerEnabled(): boolean {
    return (
      isCloud &&
      !useDeploymentPickStore().bootDeployment &&
      !isSignedOutPreview() &&
      useFeatureFlags().flags.assetsEnabled
    )
  }

  /**
   * Checks if the asset browser should be used for a given node input.
   * Combines the cloud environment check, user setting, and eligibility check.
   *
   * @param nodeType - The ComfyUI node comfyClass
   * @param widgetName - The name of the widget to check
   * @returns true if this input should use the asset browser
   */
  function shouldUseWidgetAssetPicker(
    nodeType: string | undefined,
    widgetName: string,
  ): boolean {
    return (
      isWidgetAssetPickerEnabled() &&
      isAssetBrowserEligible(nodeType, widgetName)
    )
  }

  /**
   * Gets assets for a specific node type by finding the matching category
   * and fetching all assets with that category tag
   *
   * @param nodeType - The ComfyUI node type (e.g., 'CheckpointLoaderSimple')
   * @param options - Pagination options
   * @param options.limit - Maximum number of assets to return (default: 500)
   * @param options.offset - Number of assets to skip (default: 0)
   * @returns Promise<AssetItem[]> - Full asset objects with preserved metadata
   */
  async function getAssetsForNodeType(
    nodeType: string,
    options: PaginationOptions = {},
  ): Promise<AssetItem[]> {
    const data = await getAssetsPageForNodeType(nodeType, options)

    // Return full AssetItem[] objects (don't strip like getAssetModels does)
    return data.assets
  }

  /**
   * Gets one paginated asset response for a specific node type by finding the
   * matching category and fetching assets with that category tag.
   *
   * Unlike {@link getAssetsForNodeType}, the full response envelope is
   * returned so callers can drive keyset cursor pagination from
   * `next_cursor`/`has_more`.
   *
   * @param nodeType - The ComfyUI node type (e.g., 'CheckpointLoaderSimple')
   * @param options - Pagination options
   * @param options.limit - Maximum number of assets to return (default: 500)
   * @param options.offset - Number of assets to skip (ignored when `after` is set)
   * @param options.after - Keyset cursor from a prior response's `next_cursor`
   * @param options.signal - Optional abort signal for canceling the request
   * @returns Promise<AssetResponse> - Page of assets plus pagination metadata
   */
  async function getAssetsPageForNodeType(
    nodeType: string,
    {
      limit = DEFAULT_LIMIT,
      offset = 0,
      after,
      signal,
    }: AssetPaginationOptions = {},
  ): Promise<AssetResponse> {
    if (!nodeType || typeof nodeType !== 'string') {
      return EMPTY_PAGE
    }

    const modelToNodeStore = useModelToNodeStore()
    const category = modelToNodeStore.getCategoryForNodeType(nodeType)

    if (!category) {
      return EMPTY_PAGE
    }

    return await handleAssetRequest(
      {
        includeTags: [MODELS_TAG, category],
        limit,
        offset,
        after,
        includePublic: true,
        signal,
      },
      `assets for ${nodeType}`,
    )
  }

  /**
   * Gets complete details for a specific asset by ID
   * Calls the detail endpoint which includes user_metadata and all fields
   *
   * @param id - The asset ID
   * @returns Promise<AssetItem> - Complete asset object with user_metadata
   */
  async function getAssetDetails(id: AssetId): Promise<AssetItem> {
    const res = await api.fetchApi(`${ASSETS_ENDPOINT}/${id}`)
    if (!res.ok) {
      throw new Error(
        `Unable to load asset details for ${id}: Server returned ${res.status}. Please try again.`,
      )
    }
    const data = await res.json()

    const result = assetItemSchema.safeParse(data)
    if (result.success) return result.data

    const error = fromZodError(result.error)
    throw new Error(`Invalid asset response against zod schema:\n${error}`)
  }

  /**
   * Gets assets filtered by a specific tag
   *
   * @param tag - The tag to filter by (e.g., 'models', 'input')
   * @param includePublic - Whether to include public assets (default: true)
   * @param options - Pagination options
   * @param options.limit - Maximum number of assets to return (default: 500)
   * @param options.offset - Number of assets to skip (default: 0)
   * @param options.signal - Optional abort signal for canceling the request
   * @returns Promise<AssetItem[]> - Full asset objects filtered by tag, excluding missing assets
   */
  async function getAssetsByTag(
    tag: string,
    includePublic: boolean = true,
    {
      limit = DEFAULT_LIMIT,
      offset = 0,
      after,
      signal,
    }: AssetPaginationOptions = {},
  ): Promise<AssetItem[]> {
    const data = await getAssetsPageByTag(tag, includePublic, {
      limit,
      offset,
      after,
      signal,
    })

    return data.assets
  }

  /**
   * Gets one paginated asset response filtered by a specific tag.
   */
  async function getAssetsPageByTag(
    tag: string,
    includePublic: boolean = true,
    {
      limit = DEFAULT_LIMIT,
      offset = 0,
      after,
      signal,
    }: AssetPaginationOptions = {},
  ): Promise<AssetResponse> {
    return await handleAssetRequest(
      { includeTags: [tag], limit, offset, after, includePublic, signal },
      `assets for tag ${tag}`,
    )
  }

  async function getWorkspaceLibraryAssetsPage(
    options: AssetPaginationOptions = {},
  ): Promise<AssetResponse> {
    return handleAssetRequest(
      {
        ...options,
        includeTags: [MODELS_TAG],
        includePublic: false,
        workspaceLibrary: true,
      },
      'workspace library models',
    )
  }

  /**
   * Gets every asset for a tag by walking paginated asset API responses.
   *
   * Uses keyset (cursor) pagination: each page is fetched with the prior
   * response's `next_cursor`, which is stable under concurrent inserts/deletes
   * and avoids the duplicate/skip drift that offset paging exhibits when the
   * underlying set changes mid-walk. Falls back to terminating on `has_more`
   * when the server omits `next_cursor`.
   *
   * @param tag - The tag to filter by (e.g., 'models', 'input')
   * @param includePublic - Whether to include public assets (default: true)
   * @param options - Pagination options
   * @param options.limit - Page size for each request (default: 500)
   * @param options.signal - Optional abort signal for canceling requests
   * @returns Promise<AssetItem[]> - Full asset objects filtered by tag
   */
  async function getAllAssetsByTag(
    tag: string,
    includePublic: boolean = true,
    {
      limit = DEFAULT_LIMIT,
      signal,
    }: Pick<AssetPaginationOptions, 'limit' | 'signal'> = {},
  ): Promise<AssetItem[]> {
    return walkAssetPages(`tag '${tag}'`, signal, (after) =>
      getAssetsPageByTag(tag, includePublic, {
        limit: limit > 0 ? limit : DEFAULT_LIMIT,
        after,
        signal,
      }),
    )
  }

  async function walkAssetPages(
    label: string,
    signal: AbortSignal | undefined,
    fetchPage: (after: string | undefined) => Promise<AssetResponse>,
  ): Promise<AssetItem[]> {
    const assets: AssetItem[] = []
    let after: string | undefined
    let batchCount = 0

    for (;;) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      if (batchCount++ >= MAX_PAGINATION_BATCHES) {
        console.warn(
          `Paginated walk for ${label} hit the ${MAX_PAGINATION_BATCHES}-batch backstop; returning a truncated listing.`,
        )
        return assets
      }

      const data = await fetchPage(after)
      const batch = data.assets
      if (batch.length === 0) {
        return assets
      }

      assets.push(...batch)

      // A server that returns a non-advancing cursor would loop forever.
      if (!data.has_more || !data.next_cursor || data.next_cursor === after) {
        return assets
      }

      after = data.next_cursor
    }
  }

  /**
   * Lists the unique loader names in one folder of the workspace library, the ones this deployment's Build runs apart from the ones its model rules block.
   */
  async function getWorkspaceLibraryModels(
    folder: string,
  ): Promise<WorkspaceLibraryModels> {
    const assets = await walkAssetPages(
      `workspace library folder '${folder}'`,
      undefined,
      (after) =>
        handleAssetRequest(
          {
            includeTags: [MODELS_TAG, folder],
            includePublic: false,
            workspaceLibrary: true,
            limit: DEFAULT_LIMIT,
            after,
          },
          `workspace library models in ${folder}`,
        ),
    )
    const [blocked, runnable] = partition(
      assets,
      (asset) => asset.blocked_by_model_policy === true,
    )
    return { names: loaderNames(runnable), blocked: loaderNames(blocked) }
  }

  function loaderNames(assets: AssetItem[]): string[] {
    return uniq(
      assets
        .map((asset) => asset.loader_path ?? getAssetFilename(asset))
        .filter((name) => assetFilenameSchema.safeParse(name).success),
    )
  }

  async function deleteAsset(id: AssetId): Promise<boolean> {
    let res: Response
    try {
      res = await api.fetchApi(`${ASSETS_ENDPOINT}/${id}`, {
        method: 'DELETE',
      })
    } catch (error) {
      reportError(error, {
        errorType: 'asset_deletion_request_failure',
        surface: 'assets',
      })
      throw error
    }

    if (!res.ok && res.status !== 404) {
      const error = new Error(
        `Unable to delete asset ${id}: Server returned ${res.status}`,
      )
      console.error(error)
      reportError(error, {
        errorType: 'asset_deletion_http_failure',
        surface: 'assets',
        tags: { status: res.status },
      })
      return false
    }
    notifyAssetsChanged()
    return true
  }

  function notifyAssetsChanged() {
    for (const listener of assetChangeListeners) listener()
  }

  /**
   * Calls back after this client deletes an asset, adds or removes an asset's tags, or an import finishes at once; returns the unsubscribe.
   */
  function onAssetsChanged(callback: () => void): () => void {
    assetChangeListeners.add(callback)
    return () => {
      assetChangeListeners.delete(callback)
    }
  }

  /**
   * Update metadata of an asset by ID
   * Only available in cloud environment
   *
   * @param id - The asset ID (UUID)
   * @param newData - The data to update
   * @returns Promise<AssetUpdated>
   * @throws Error if update fails
   */
  async function updateAsset(
    id: AssetId,
    newData: AssetUpdatePayload,
  ): Promise<AssetUpdateResult> {
    const res = await api.fetchApi(`${ASSETS_ENDPOINT}/${id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(newData),
    })

    if (!res.ok) {
      console.error(
        new Error(
          `Unable to update asset ${id}: Server returned ${res.status}`,
        ),
      )
      return { kind: 'failed', serverState: 'unknown' }
    }

    let response: unknown
    try {
      response = await res.json()
    } catch (error) {
      console.error(
        `Unable to update asset ${id}: Invalid JSON response`,
        error,
      )
      return { kind: 'failed', serverState: 'unknown' }
    }

    const newAsset = assetUpdatedSchema.safeParse(response)
    if (newAsset.success) {
      return { kind: 'updated', asset: newAsset.data }
    }

    console.error(
      new Error(
        `Unable to update asset ${id}: Invalid response - ${newAsset.error}`,
      ),
    )
    return { kind: 'failed', serverState: 'unknown' }
  }

  /**
   * Retrieves metadata from a download URL without downloading the file
   *
   * @param url - Download URL to retrieve metadata from (will be URL-encoded)
   * @returns Promise with metadata including content_length, final_url, filename, etc.
   * @throws Error if metadata retrieval fails
   */
  async function getAssetMetadata(url: string): Promise<AssetMetadata> {
    const encodedUrl = encodeURIComponent(url)
    const res = await api.fetchApi(
      `${ASSETS_ENDPOINT}/remote-metadata?url=${encodedUrl}`,
    )

    if (!res.ok) {
      const { code } = await parseErrorResponse(res)
      throw new Error(getLocalizedErrorMessage(code))
    }

    const data: AssetMetadata = await res.json()
    if (data.validation?.is_valid === false) {
      throw new Error(
        getLocalizedErrorMessage(
          data.validation.errors?.[0]?.code || 'UNKNOWN_ERROR',
        ),
      )
    }

    return data
  }

  /**
   * Uploads an asset by providing a URL to download from
   *
   * @param params - Upload parameters
   * @param params.url - HTTP/HTTPS URL to download from
   * @param params.name - Display name (determines extension)
   * @param params.tags - Optional freeform tags
   * @param params.user_metadata - Optional custom metadata object
   * @param params.preview_id - Optional UUID for preview asset
   * @returns Promise<AssetItem & { created_new: boolean }> - Asset object with created_new flag
   * @throws Error if upload fails
   */
  async function uploadAssetFromUrl(params: {
    url: string
    name: string
    tags?: string[]
    user_metadata?: Record<string, unknown>
    preview_id?: string
  }): Promise<AssetItem & { created_new: boolean }> {
    const res = await api.fetchApi(ASSETS_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params),
    })

    if (!res.ok) {
      throw new Error(
        st(
          'assetBrowser.errorUploadFailed',
          'Failed to upload asset. Please try again.',
        ),
      )
    }

    const asset = validateUploadedAssetResponse(await res.json())
    return asset
  }

  /**
   * Uploads an asset from base64 data
   *
   * @param params - Upload parameters
   * @param params.data - Base64 data URL (e.g., "data:image/png;base64,...")
   * @param params.name - Display name (determines extension)
   * @param params.tags - Optional freeform tags
   * @param params.user_metadata - Optional custom metadata object
   * @param params.inDefaultProject - Create the asset in the Default project instead of the selected one
   * @returns Promise<AssetItem & { created_new: boolean }> - Asset object with created_new flag
   * @throws Error if upload fails
   */
  async function uploadAssetFromBase64(params: {
    data: string
    name: string
    tags?: string[]
    user_metadata?: Record<string, unknown>
    inDefaultProject?: boolean
  }): Promise<AssetItem & { created_new: boolean }> {
    // Validate that data is a data URL
    if (!params.data || !params.data.startsWith('data:')) {
      throw new Error(
        'Invalid data URL: expected a string starting with "data:"',
      )
    }

    // Convert base64 data URL to Blob
    const blob = await fetch(params.data).then((r) => r.blob())

    // Create FormData and append the blob
    const formData = new FormData()
    formData.append('file', blob, params.name)

    if (params.tags) {
      formData.append('tags', JSON.stringify(params.tags))
    }

    if (params.user_metadata) {
      formData.append('user_metadata', JSON.stringify(params.user_metadata))
    }

    const res = await api.fetchApi(ASSETS_ENDPOINT, {
      method: 'POST',
      body: formData,
      omitProject: params.inDefaultProject,
    })

    if (!res.ok) {
      throw new Error(
        `Failed to upload asset from base64: ${res.status} ${res.statusText}`,
      )
    }

    const asset = validateUploadedAssetResponse(await res.json())
    return asset
  }

  /**
   * Add tags to an asset
   * @param id - The asset ID (UUID)
   * @param tags - Tags to add
   * @returns Promise<TagsOperationResult>
   */
  async function addAssetTags(
    id: string,
    tags: string[],
  ): Promise<TagsOperationResult> {
    const res = await api.fetchApi(`${ASSETS_ENDPOINT}/${id}/tags`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tags }),
    })

    if (!res.ok) {
      throw new Error(
        `Unable to add tags to asset ${id}: Server returned ${res.status}`,
      )
    }
    notifyAssetsChanged()

    const result = await res.json()
    const parseResult = tagsOperationResultSchema.safeParse(result)
    if (!parseResult.success) {
      throw fromZodError(parseResult.error)
    }
    return parseResult.data
  }

  /**
   * Remove tags from an asset
   * @param id - The asset ID (UUID)
   * @param tags - Tags to remove
   * @returns Promise<TagsOperationResult>
   */
  async function removeAssetTags(
    id: string,
    tags: string[],
  ): Promise<TagsOperationResult> {
    const res = await api.fetchApi(`${ASSETS_ENDPOINT}/${id}/tags`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tags }),
    })

    if (!res.ok) {
      throw new Error(
        `Unable to remove tags from asset ${id}: Server returned ${res.status}`,
      )
    }
    notifyAssetsChanged()

    const result = await res.json()
    const parseResult = tagsOperationResultSchema.safeParse(result)
    if (!parseResult.success) {
      throw fromZodError(parseResult.error)
    }
    return parseResult.data
  }

  /**
   * Uploads an asset asynchronously using the /api/assets/download endpoint
   * Returns immediately with either the asset (if already exists) or a task to track
   *
   * @param params - Upload parameters
   * @param params.source_url - HTTP/HTTPS URL to download from
   * @param params.tags - Optional freeform tags
   * @param params.user_metadata - Optional custom metadata object
   * @param params.preview_id - Optional UUID for preview asset
   * @returns Promise<AsyncUploadResponse> - Either sync asset or async task info
   * @throws Error if upload fails
   */
  async function uploadAssetAsync(params: {
    source_url: string
    tags?: string[]
    user_metadata?: Record<string, unknown>
    preview_id?: string
  }): Promise<AsyncUploadResponse> {
    const res = await api.fetchApi(ASSETS_DOWNLOAD_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    })

    if (!res.ok) {
      throw new Error(
        st(
          'assetBrowser.errorUploadFailed',
          'Failed to upload asset. Please try again.',
        ),
      )
    }

    const data = await res.json()

    if (res.status === 202) {
      const result = asyncUploadResponseSchema.safeParse({
        type: 'async',
        task: data,
      })
      if (!result.success) {
        throw new Error(
          st(
            'assetBrowser.errorUploadFailed',
            'Failed to parse async upload response. Please try again.',
          ),
        )
      }
      if (
        result.data.type === 'async' &&
        result.data.task.status === 'completed'
      ) {
        notifyAssetsChanged()
      }
      return result.data
    }

    const result = asyncUploadResponseSchema.safeParse({
      type: 'sync',
      asset: data,
    })
    if (!result.success) {
      throw new Error(
        st(
          'assetBrowser.errorUploadFailed',
          'Failed to parse sync upload response. Please try again.',
        ),
      )
    }
    notifyAssetsChanged()
    return result.data
  }

  async function importPublishedAssets(
    body: ImportPublishedAssetsRequest,
  ): Promise<{ ok: true } | { ok: false; status: number | null }> {
    let response: Response
    try {
      response = await api.fetchApi('/assets/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    } catch (error) {
      reportError(error, {
        errorType: 'failure_importing_published_assets',
        surface: 'assets',
      })
      return { ok: false, status: null }
    }
    return response.ok ? { ok: true } : { ok: false, status: response.status }
  }

  async function createAssetExport(
    params: AssetExportOptions,
  ): Promise<{ task_id: string; status: string; message?: string }> {
    const res = await api.fetchApi(ASSETS_EXPORT_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    })

    if (!res.ok) {
      throw new Error(`Failed to create asset export: ${res.status}`)
    }

    return await res.json()
  }

  async function getExportDownloadUrl(
    exportName: string,
  ): Promise<{ url: string; expires_at?: string }> {
    const res = await api.fetchApi(`/assets/exports/${exportName}`)

    if (!res.ok) {
      throw new Error(`Failed to get export download URL: ${res.status}`)
    }

    return await res.json()
  }

  return {
    getAssetModels,
    invalidateModelBuckets,
    onModelsScanned,
    seedModelAssets,
    isWidgetAssetPickerEnabled,
    isAssetBrowserEligible,
    shouldUseWidgetAssetPicker,
    getAssetsForNodeType,
    getAssetsPageForNodeType,
    getAssetDetails,
    getAssetsByTag,
    getAssetsPageByTag,
    getAllAssetsByTag,
    getWorkspaceLibraryModels,
    getWorkspaceLibraryAssetsPage,
    deleteAsset,
    onAssetsChanged,
    updateAsset,
    addAssetTags,
    removeAssetTags,
    getAssetMetadata,
    uploadAssetFromUrl,
    uploadAssetFromBase64,
    uploadAssetAsync,
    importPublishedAssets,
    createAssetExport,
    getExportDownloadUrl,
  }
}

export const assetService = createAssetService()
