import { createTimeoutSignal } from '@comfyorg/api-client/abortSignal'
import type { ImageLoadFailureMetadata } from '@comfyorg/telemetry/types'

const MAX_PROBES_PER_PAGE = 20

const PROBE_TIMEOUT_MS = 2_000

let probesIssued = 0

export function resetImageFailureProbesForTest(): void {
  probesIssued = 0
}

function resourceKind(url: URL): ImageLoadFailureMetadata['resource_kind'] {
  const type = url.searchParams.get('type')
  if (type === 'output' || type === 'input' || type === 'temp') return type
  return url.searchParams.has('filename') ? 'unspecified' : 'not_api_view'
}

function filenameKind(url: URL): ImageLoadFailureMetadata['filename_kind'] {
  const filename = url.searchParams.get('filename')
  if (!filename) return 'none'
  if (filename.startsWith('template-')) return 'template'
  if (/^[0-9a-f]{64}\./i.test(filename)) return 'content_hash'
  return 'named'
}

function abandonOnUnload(
  signal: AbortSignal,
): Promise<Pick<ImageLoadFailureMetadata, 'probe_outcome'>> {
  return new Promise((resolve) => {
    window.addEventListener(
      'pagehide',
      () => resolve({ probe_outcome: 'probe_abandoned' }),
      { once: true, signal },
    )
  })
}

async function probeStatus(
  src: string,
): Promise<Pick<ImageLoadFailureMetadata, 'status' | 'probe_outcome'>> {
  if (probesIssued >= MAX_PROBES_PER_PAGE) {
    return { probe_outcome: 'probe_capped' }
  }
  probesIssued += 1

  try {
    const response = await fetch(src, {
      method: 'GET',
      credentials: 'include',
      headers: { Range: 'bytes=0-0' },
      redirect: 'manual',
      signal: createTimeoutSignal(PROBE_TIMEOUT_MS),
    })
    if (response.type === 'opaqueredirect') {
      return { probe_outcome: 'probe_redirected' }
    }
    void response.body?.cancel().catch(() => {})
    return { status: response.status, probe_outcome: 'probed' }
  } catch (error) {
    return {
      probe_outcome:
        error instanceof DOMException && error.name === 'TimeoutError'
          ? 'probe_timeout'
          : 'probe_failed',
    }
  }
}

export async function describeImageLoadFailure(
  src: string,
): Promise<ImageLoadFailureMetadata> {
  const base: ImageLoadFailureMetadata = {
    source: 'node_image_preview',
    page_age_ms: Math.round(performance.now()),
    online: navigator.onLine,
    resource_kind: 'not_api_view',
    filename_kind: 'none',
    probe_outcome: 'probe_blocked',
  }

  if (!src.trim()) return { ...base, probe_outcome: 'invalid_src' }

  let url: URL
  try {
    url = new URL(src, window.location.href)
  } catch {
    return { ...base, probe_outcome: 'invalid_src' }
  }

  const shape = {
    ...base,
    resource_kind: resourceKind(url),
    filename_kind: filenameKind(url),
    same_origin: url.origin === window.location.origin,
  }

  if (!shape.same_origin) return shape

  const settled = new AbortController()
  try {
    return {
      ...shape,
      ...(await Promise.race([
        probeStatus(src),
        abandonOnUnload(settled.signal),
      ])),
    }
  } finally {
    settled.abort()
  }
}
