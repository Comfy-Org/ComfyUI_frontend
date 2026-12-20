import type {
  ImportPublishedAssetsRequest,
  ListAssetsData,
} from '@comfyorg/ingest-types'
import { partition, uniq } from 'es-toolkit'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromZodError } from 'zod-validation-error'
import { z } from 'zod'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { st } from '@/i18n'
import { ASSETS_SEED_FAST_COMPLETE_EVENT } from '@/platform/assets/constants/assetEvents'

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
import {
  getAssetCategories,
  getAssetFilename,
  isModelTypeCovered,
  MODELS_TAG,
  MISSING_TAG,
} from '@comfyorg/assets-core/metadata'
import { cappedTotalParams } from '@/platform/assets/utils/cappedTotalParams'
import { isSignedOutPreview } from '@/platform/cloud/signedOutPreview/signedOutPreview'
import { isCloud } from '@/platform/distribution/types'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { api } from '@/scripts/api'
import { useModelToNodeStore } from '@/stores/modelToNodeStore'
import { parseErrorResponse } from '@/platform/remote/comfyui/errors'

export interface PaginationOptions {
  limit?: number
  offset?: number
}

export interface AssetPaginationOptions extends PaginationOptions {
  after?: string
  signal?: AbortSignal
}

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

function getLocalizedErrorMessage(errorCode: string): string {
  const errorMessages: Record<string, string> = {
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

    INVALID_URL: st('assetBrowser.errorInvalidUrl', 'Please provide a URL.'),
    INVALID_URL_FORMAT: st(
      'assetBrowser.errorInvalidUrlFormat',
      'The URL format is invalid. Please check and try again.',
    ),
    UNSUPPORTED_SOURCE: st(
      'assetBrowser.errorUnsupportedSource',
      'This URL is not supported. Only Hugging Face and Civitai URLs are allowed.',
    ),

    UNAUTHORIZED: st(
      'assetBrowser.errorUnauthorized',
      'Please sign in to continue.',
    ),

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
const MAX_PAGINATION_BATCHES = 1000

const DEFAULT_EXCLUDED_ASSET_TAGS = [MISSING_TAG]
const EMPTY_PAGE: AssetResponse = { assets: [], total: 0, has_more: false }

const uploadedAssetResponseSchema = assetItemSchema.extend({
  created_new: z.boolean(),
})

function normalizeAssetTags(tags: string[]): string[] {
  return tags.map((tag) => tag.trim()).filter(Boolean)
}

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

function createAssetService() {
  const assetChangeListeners = new Set<() => void>()

  let modelBuckets: Map<string, AssetItem[]> | null = null
  let modelBucketsRequestId = 0
  let pendingModelBuckets: Promise<Map<string, AssetItem[]>> | null = null
  let modelBucketsMode: boolean | null = null

  function invalidateModelBuckets(): void {
    modelBucketsRequestId++
    modelBuckets = null
    pendingModelBuckets = null
  }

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
  async function buildModelBuckets(
    modelTypeMode: boolean,
  ): Promise<Map<string, AssetItem[]>> {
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

      if (modelTypeMode && !asset.loader_path) {
        console.warn(
          `Asset ${asset.id} (${asset.name}) has no loader_path; skipping.`,
        )
        continue
      }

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

  async function loadModelBuckets(): Promise<Map<string, AssetItem[]>> {
    const modelTypeMode = useFeatureFlags().flags.supportsModelTypeTags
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
      name: asset.loader_path ?? getAssetFilename(asset),
      pathIndex: 0,
    }))
  }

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

  function onModelsScanned(callback: () => void | Promise<void>): () => void {
    const handler = () => {
      void callback()
    }
    api.addCustomEventListener(ASSETS_SEED_FAST_COMPLETE_EVENT, handler)
    return () => {
      api.removeCustomEventListener(ASSETS_SEED_FAST_COMPLETE_EVENT, handler)
    }
  }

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

  function shouldUseWidgetAssetPicker(
    nodeType: string | undefined,
    widgetName: string,
  ): boolean {
    return (
      isWidgetAssetPickerEnabled() &&
      isAssetBrowserEligible(nodeType, widgetName)
    )
  }

  async function getAssetsForNodeType(
    nodeType: string,
    options: PaginationOptions = {},
  ): Promise<AssetItem[]> {
    const data = await getAssetsPageForNodeType(nodeType, options)

    return data.assets
  }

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

      const cursorDidNotAdvance = data.next_cursor === after
      if (!data.has_more || !data.next_cursor || cursorDidNotAdvance) {
        return assets
      }

      after = data.next_cursor
    }
  }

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

  async function deleteAsset(id: AssetId): Promise<void> {
    const res = await api.fetchApi(`${ASSETS_ENDPOINT}/${id}`, {
      method: 'DELETE',
    })

    if (!res.ok && res.status !== 404) {
      throw new Error(
        `Unable to delete asset ${id}: Server returned ${res.status}`,
      )
    }
    notifyAssetsChanged()
  }

  function notifyAssetsChanged() {
    for (const listener of assetChangeListeners) listener()
  }

  function onAssetsChanged(callback: () => void): () => void {
    assetChangeListeners.add(callback)
    return () => {
      assetChangeListeners.delete(callback)
    }
  }

  async function updateAsset(
    id: AssetId,
    newData: AssetUpdatePayload,
  ): Promise<AssetUpdated> {
    const res = await api.fetchApi(`${ASSETS_ENDPOINT}/${id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(newData),
    })

    if (!res.ok) {
      throw new Error(
        `Unable to update asset ${id}: Server returned ${res.status}`,
      )
    }

    const newAsset = assetUpdatedSchema.safeParse(await res.json())
    if (newAsset.success) {
      return newAsset.data
    }

    throw new Error(
      `Unable to update asset ${id}: Invalid response - ${newAsset.error}`,
    )
  }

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

  async function uploadAssetFromBase64(params: {
    data: string
    name: string
    tags?: string[]
    user_metadata?: Record<string, unknown>
    inDefaultProject?: boolean
  }): Promise<AssetItem & { created_new: boolean }> {
    if (!params.data || !params.data.startsWith('data:')) {
      throw new Error(
        'Invalid data URL: expected a string starting with "data:"',
      )
    }

    const blob = await fetch(params.data).then((r) => r.blob())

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
