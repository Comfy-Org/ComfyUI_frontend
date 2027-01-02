import { isMediaRoute } from '@comfyorg/api-client/mediaRoute'
import { scopeMediaRoute } from '@comfyorg/api-client/sessionMediaUrl'
import { webSessionRequests } from '@comfyorg/api-client/webSessionFetch'
import { getAssetSubfolder, getAssetType } from '@comfyorg/assets-core/metadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { isCloud } from '@/platform/distribution/types'
import { api } from '@/scripts/api'
import { isResultItemType } from '@/utils/typeGuardUtil'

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

export function getAssetContentId(
  asset: Pick<AssetItem, 'id' | 'user_metadata'>,
): string {
  return getOutputAssetMetadata(asset.user_metadata)?.assetId || asset.id
}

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
