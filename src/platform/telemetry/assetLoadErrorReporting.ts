import { parsePreloadError } from '@/utils/preloadErrorUtil'

import { reportError } from '@comfyorg/telemetry/reportError'

import { isExtensionImportError } from './customNodeLoadTelemetry'

function isFirstPartyResource(url: string): boolean {
  try {
    return new URL(url, window.location.href).origin === window.location.origin
  } catch {
    return true
  }
}

export function reportResourceLoadError(url: string, tagName: string): void {
  if (!isFirstPartyResource(url)) return

  if (__DISTRIBUTION__ !== 'cloud') {
    console.error('[resource:loadError]', { url, tagName })
    return
  }

  reportError(new Error(`Resource load failed: ${url}`), {
    surface: 'platform',
    errorType: 'resource_load_error',
    tags: { tag_name: tagName },
  })
}

export function reportPreloadError(error: Error): void {
  const info = parsePreloadError(error)

  if (__DISTRIBUTION__ !== 'cloud') {
    console.error('[vite:preloadError]', {
      url: info.url,
      fileType: info.fileType,
      chunkName: info.chunkName,
      message: info.message,
    })
    return
  }

  reportError(error, {
    surface: 'platform',
    errorType: 'vite_preload_error',
    tags: {
      file_type: info.fileType,
      chunk_name: info.chunkName ?? undefined,
    },
    context: {
      url: info.url,
      fileType: info.fileType,
      chunkName: info.chunkName,
    },
  })
}

export function reportPreloadErrorUnlessExtensionImport(error: Error): void {
  setTimeout(() => {
    if (!isExtensionImportError(error)) reportPreloadError(error)
  })
}
