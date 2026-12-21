import type { AssetLineageResponse } from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { AxiosRequestConfig } from 'axios'
import axios from 'axios'

import {
  handleAxiosError,
  ingestApiClient,
  requestAuth,
} from '@/platform/remote/ingest/ingestApi'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { ingestApiUrl } from '@/platform/remote/ingest/ingestApiUrl'

/** `hidden` covers both a workspace without lineage and an asset the caller cannot read. */
type LineageRead<T> =
  | { status: 'ok'; data: T }
  | { status: 'hidden' }
  | { status: 'limited'; retryAfterSeconds: number }
  | { status: 'failed' }

function refusedRead(
  error: unknown,
  operation: string,
): Exclude<LineageRead<never>, { status: 'ok' }> {
  try {
    handleAxiosError(error, operation)
  } catch (handled) {
    if (handled instanceof WorkspaceApiError) {
      if (handled.status === 404) return { status: 'hidden' }
      if (handled.status === 429) {
        return {
          status: 'limited',
          retryAfterSeconds: handled.retryAfterSeconds ?? 0,
        }
      }
    }
    reportError(handled, {
      surface: 'assets',
      errorType: 'failure_loading_asset_lineage',
    })
  }
  return { status: 'failed' }
}

async function read<T>(
  route: string,
  operation: string,
  signal: AbortSignal,
  options: Pick<AxiosRequestConfig, '__skipStatusRetry'>,
): Promise<LineageRead<T>> {
  try {
    const auth = await requestAuth({ inSelectedProject: false })
    const response = await ingestApiClient.get<T>(ingestApiUrl(route), {
      ...auth,
      ...options,
      signal,
    })
    return { status: 'ok', data: response.data }
  } catch (error) {
    if (axios.isCancel(error) || signal.aborted) return { status: 'failed' }
    return refusedRead(error, operation)
  }
}

export function readAssetLineage(assetId: string, signal: AbortSignal) {
  return read<AssetLineageResponse>(
    `/assets/${encodeURIComponent(assetId)}/lineage`,
    'getAssetLineage',
    signal,
    { __skipStatusRetry: true },
  )
}
