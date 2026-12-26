/**
 * Utilities for constructing asset URLs
 */

import { isMediaRoute } from '@comfyorg/api-client/mediaRoute'
import { scopeMediaRoute } from '@comfyorg/api-client/sessionMediaUrl'
import { webSessionRequests } from '@comfyorg/api-client/webSessionFetch'
import { getAssetSubfolder, getAssetType } from '@comfyorg/assets-core/metadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { getMediaTypeFromFilename } from '@comfyorg/shared-frontend-utils/formatUtil'
import { parseUrl } from '@comfyorg/shared-frontend-utils/urlSafety'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { isCloud } from '@/platform/distribution/types'
import { api } from '@/scripts/api'
import { isResultItemType } from '@/utils/typeGuardUtil'

/**
 * Get the download/view URL for an asset
 * Constructs the proper URL with filename encoding, type, and subfolder parameters
 *
 * @param asset The asset to get URL for
 * @param defaultType Default type if asset doesn't have tags (default: 'output')
 * @returns Full URL for viewing/downloading the asset
 *
 * @example
 * const url = getAssetUrl(asset)
 * downloadFile(url, asset.name)
 */
export function getAssetUrl(
  asset: AssetItem,
  defaultType: 'input' | 'output' = 'output',
): string {
  const assetType = getAssetType(asset, defaultType)
  const subfolder = getAssetSubfolder(asset)
  const params = new URLSearchParams()
  params.set('filename', asset.name)
  params.set('type', assetType)
  if (subfolder) {
    params.set('subfolder', subfolder)
  }
  return api.apiURL(`/view?${params}`)
}

/** `/view` URL of the asset's own file, not its preview. */
export function getAssetViewUrl(asset: AssetItem): string {
  const root = asset.tags.find(isResultItemType)
  if (!asset.loader_path || !root) return getAssetUrl(asset)
  const slash = asset.loader_path.lastIndexOf('/')
  const params = new URLSearchParams({
    filename: asset.loader_path.slice(slash + 1),
    type: root,
  })
  if (slash > 0) params.set('subfolder', asset.loader_path.slice(0, slash))
  return api.apiURL(`/view?${params}`)
}

function isLocalJxl(filename: string) {
  return !isCloud && filename.toLowerCase().endsWith('.jxl')
}

export function getAssetMediaType(filename: string) {
  return isLocalJxl(filename) ? 'image' : getMediaTypeFromFilename(filename)
}

function getJxlViewBinding(asset: AssetItem): URLSearchParams | undefined {
  if (!asset.preview_url || asset.preview_id) return
  const endpoint = parseUrl(api.apiURL('/view'), window.location.href)
  if (!endpoint) return
  const preview = parseUrl(asset.preview_url, endpoint.href)
  if (preview?.origin !== endpoint.origin) return
  const directPath = endpoint.pathname.replace(/\/api\/view$/, '/view')
  const paths = [endpoint.pathname, directPath, '/api/view', '/view']
  if (!paths.includes(preview.pathname)) return

  const params = preview.searchParams
  if (
    !isResultItemType(params.get('type') ?? undefined) ||
    !isLocalJxl(params.get('filename') ?? '')
  )
    return
  return params
}

function getJxlLoaderBinding(asset: AssetItem): URLSearchParams | undefined {
  const roots = new Set(asset.tags.filter(isResultItemType))
  if (roots.size !== 1 || !asset.loader_path) return
  const [root] = roots

  const slash = asset.loader_path.lastIndexOf('/')
  const filename = asset.loader_path.slice(slash + 1)
  if (!isLocalJxl(filename)) return

  const params = new URLSearchParams({ filename, type: root })
  if (slash > 0) params.set('subfolder', asset.loader_path.slice(0, slash))
  return params
}

export function getLocalJxlPreviewUrl(asset: AssetItem): string | undefined {
  if (!isLocalJxl(asset.name)) return

  const file = getJxlViewBinding(asset) ?? getJxlLoaderBinding(asset)
  if (!file) return
  file.set('preview', 'webp')
  file.set('prefer_original', 'jxl')
  return api.apiURL(`/view?${file}`)
}

export type LocalJxlImageCandidates = {
  identity: string
  urls: readonly (string | undefined)[]
}

export function getLocalJxlImageCandidates(
  asset: AssetItem,
  surface: 'thumbnail' | 'inspect',
): LocalJxlImageCandidates | undefined {
  if (!isLocalJxl(asset.name)) return
  const negotiated = getLocalJxlPreviewUrl(asset)
  const urls =
    surface === 'thumbnail'
      ? [
          negotiated,
          resolveMediaSrc(asset.thumbnail_url),
          resolveMediaSrc(asset.preview_url),
        ]
      : [
          negotiated,
          useFeatureFlags().flags.assetsEnabled || !asset.preview_id
            ? getAssetInlineMediaUrl(asset)
            : undefined,
        ]
  return { identity: getAssetContentId(asset), urls }
}

/**
 * Id of the assets-API asset holding this item's own file. A card grouped per
 * job carries the job id as its `id` and keeps its own asset id in metadata.
 */
export function getAssetContentId(
  asset: Pick<AssetItem, 'id' | 'user_metadata'>,
): string {
  return getOutputAssetMetadata(asset.user_metadata)?.assetId || asset.id
}

/**
 * URL of the asset's own file, for downloading or loading it whole.
 *
 * With the assets API enabled the file is served by id, so no path inference
 * is needed and a preview that is only a thumbnail is never mistaken for the
 * file. Otherwise the item came from the history API, whose `preview_url`
 * already points at the file, with a `/view` URL as fallback.
 *
 * `disposition: 'inline'` asks the assets-API content endpoint to serve the
 * file for in-page rendering (e.g. a `<video>` source) instead of its
 * default `attachment` disposition, which browsers try to save rather than
 * play. It has no effect on the history-backed fallback, whose `/view`
 * endpoint has no such distinction.
 */
export function getAssetFileUrl(
  asset: AssetItem,
  options?: { disposition?: 'inline' | 'attachment' },
): string {
  if (useFeatureFlags().flags.assetsEnabled) {
    const query = options?.disposition
      ? `?disposition=${options.disposition}`
      : ''
    return api.apiURL(`/assets/${getAssetContentId(asset)}/content${query}`)
  }
  return asset.preview_url || getAssetUrl(asset)
}

/**
 * URL for loading the asset's own video or audio file into a `<video>` or
 * `<audio>` `src`, which sends cookies but no headers.
 *
 * On Cloud, a cookie-authenticated `/assets/:id/content` request is looked up
 * in the session's default workspace only, so it 404s for an asset that lives
 * in another workspace. `/view` looks across the user's workspaces, so an
 * asset with a content hash is loaded through `/view?filename=<hash>`, the same
 * way image previews are. Without a hash (or off Cloud) this falls back to
 * {@link getAssetFileUrl} with an inline disposition.
 *
 * @param asset The asset whose file should be played
 * @returns The URL to set as the media element's `src`
 */
export function getAssetInlineMediaUrl(asset: AssetItem): string {
  if (isCloud && asset.hash) {
    const params = new URLSearchParams({
      filename: asset.hash,
      type: getAssetType(asset),
    })
    return api.apiURL(`/view?${params}`)
  }
  return getAssetFileUrl(asset, { disposition: 'inline' })
}

/**
 * Prepares a server-supplied media URL (e.g. `thumbnail_url`/`preview_url`)
 * for an `<img>`, `<video>` or `<audio>` `src`, which sends cookies but no
 * headers.
 *
 * Root-relative media routes go through `api.apiURL` so a web session names
 * its workspace on them, as do absolute URLs on this page's own origin. Any
 * other URL is returned as is: other-origin and signed external URLs, `blob:`
 * and `data:` URLs, protocol-relative URLs and non-media routes.
 *
 * @param url The URL the server supplied, if any
 * @returns The URL to load, or an empty string when there is none
 */
export function resolveMediaSrc(url: string | undefined): string {
  if (!url) return ''
  if (url.startsWith('//')) return url
  if (url.startsWith('/')) return isMediaRoute(url) ? api.apiURL(url) : url
  return scopeSameOriginMediaUrl(url)
}

function scopeSameOriginMediaUrl(url: string): string {
  const requests = webSessionRequests()
  if (!requests || !/^https?:\/\//i.test(url)) return url
  try {
    const parsed = new URL(url)
    if (parsed.origin !== window.location.origin) return url
    const route = `${parsed.pathname}${parsed.search}${parsed.hash}`
    const scoped = scopeMediaRoute(route, requests.workspaceId())
    return scoped === route ? url : `${parsed.origin}${scoped}`
  } catch {
    return url
  }
}
