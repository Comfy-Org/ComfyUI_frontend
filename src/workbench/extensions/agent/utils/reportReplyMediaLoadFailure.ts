import { useTelemetry } from '@comfyorg/telemetry'
import type { AgentReplyMediaLoadFailureMetadata } from '@comfyorg/telemetry/types'

import { DISTRIBUTION } from '@/platform/distribution/types'
import { parseUrl } from '@/utils/urlSafety'

function classifyMediaUrl(
  url: URL | null
): Pick<AgentReplyMediaLoadFailureMetadata, 'url_type' | 'resource_kind'> {
  if (!url || !['https:', 'http:'].includes(url.protocol)) {
    return { url_type: 'other' }
  }
  if (url.origin !== location.origin) return { url_type: 'external' }
  if (!['/api/view', '/view'].includes(url.pathname))
    return { url_type: 'other' }

  const type = url.searchParams.get('type')
  if (type === 'output' || type === 'temp' || type === 'input') {
    return { url_type: 'api_view', resource_kind: type }
  }
  return { url_type: 'api_view' }
}

function getFailedResponseStatus(url: URL | null): number | undefined {
  if (!url) return

  // Native media error events carry no response code. Use the browser's
  // timing entry when it exposes the original failed response.
  const timing = performance.getEntriesByName(url.href, 'resource').at(-1)
  if (!timing || !('responseStatus' in timing)) return

  const { responseStatus } = timing
  if (
    typeof responseStatus === 'number' &&
    responseStatus >= 400 &&
    responseStatus <= 599
  ) {
    return responseStatus
  }
}

export function reportReplyMediaLoadFailure(
  mediaKind: AgentReplyMediaLoadFailureMetadata['media_kind'],
  src: string
): void {
  const telemetry = useTelemetry()
  if (!telemetry) return

  const url = src ? parseUrl(src, document.baseURI) : null
  const status = getFailedResponseStatus(url)
  telemetry.trackAgentReplyMediaLoadFailed({
    media_kind: mediaKind,
    ...classifyMediaUrl(url),
    environment: DISTRIBUTION === 'localhost' ? 'local' : DISTRIBUTION,
    ...(status === undefined ? {} : { status })
  })
}
