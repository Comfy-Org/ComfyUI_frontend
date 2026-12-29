import { toError } from '@comfyorg/shared-frontend-utils/errorUtil'

import { t } from '@/i18n'
import { assetService } from '@/platform/assets/services/assetService'
import { api } from '@/scripts/api'

type ExportDownload = { ok: true; url: string } | { ok: false; error: Error }

function unsupportedUrl(): ExportDownload {
  return {
    ok: false,
    error: new Error(t('exportToast.unsupportedDownloadUrl')),
  }
}

function toDownload(url: string): ExportDownload {
  const trimmedUrl = url.trim()
  if (
    !trimmedUrl ||
    trimmedUrl.startsWith('//') ||
    trimmedUrl.startsWith('\\') ||
    trimmedUrl.startsWith('/\\')
  ) {
    return unsupportedUrl()
  }
  const resolvedUrl = trimmedUrl.startsWith('/')
    ? api.apiURL(trimmedUrl)
    : trimmedUrl
  let parsedUrl: URL
  try {
    parsedUrl = new URL(resolvedUrl, document.baseURI)
  } catch {
    return unsupportedUrl()
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return unsupportedUrl()
  }
  return { ok: true, url: parsedUrl.href }
}

/** Looks up where a finished export's ZIP downloads from. */
export async function resolveExportDownload(
  exportName: string,
): Promise<ExportDownload> {
  try {
    const { url } = await assetService.getExportDownloadUrl(exportName)
    return toDownload(url)
  } catch (error) {
    return { ok: false, error: toError(error) }
  }
}

const FRAME_LIFETIME_MS = 60_000

/** Downloads an attachment URL without a user gesture and without leaving the page. */
export function saveAttachmentInBackground(url: string) {
  const frame = document.createElement('iframe')
  frame.hidden = true
  frame.src = url
  document.body.appendChild(frame)
  setTimeout(() => frame.remove(), FRAME_LIFETIME_MS)
}
