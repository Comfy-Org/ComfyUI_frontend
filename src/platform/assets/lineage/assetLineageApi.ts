import type { AssetItem } from '@comfyorg/assets-core/schema'
import { assetItemSchema } from '@comfyorg/assets-core/schema'
import type {
  AssetDownloadResponse,
  AssetLineageResponse,
  AssetLineageSourcesResponse,
  CreateLineageTraceExportData,
} from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { AxiosRequestConfig } from 'axios'
import axios from 'axios'

import { mapOutputFileToAssetItem } from '@/platform/assets/adapters/outputAssetMappers'
import {
  handleAxiosError,
  ingestApiClient,
  requestAuth,
} from '@/platform/remote/ingest/ingestApi'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { ingestApiUrl } from '@/platform/remote/ingest/ingestApiUrl'

type LineageRead<T> =
  | { status: 'ok'; data: T }
  | { status: 'hidden' }
  | { status: 'limited'; retryAfterSeconds: number }
  | { status: 'failed' }

function refusedRead(
  error: unknown,
  operation: string,
  errorType: string,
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
      errorType,
    })
  }
  return { status: 'failed' }
}

async function read<T>(
  route: string,
  operation: string,
  signal: AbortSignal,
  options?: Pick<AxiosRequestConfig, 'params' | '__skipStatusRetry'>,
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
    return refusedRead(error, operation, 'failure_loading_asset_lineage')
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

interface SourcesPage {
  slotRef: string
  cursor?: string
  limit: number
}

export function readLineageSources(
  assetId: string,
  { slotRef, cursor, limit }: SourcesPage,
  signal: AbortSignal,
) {
  return read<AssetLineageSourcesResponse>(
    `/assets/${encodeURIComponent(assetId)}/lineage/sources`,
    'getAssetLineageSources',
    signal,
    {
      params: { slot_ref: slotRef, cursor, limit },
      __skipStatusRetry: true,
    },
  )
}

/** Reads a file another file's lineage names, which may sit in any project. */
export async function readLineageFile(
  assetId: string,
  signal: AbortSignal,
): Promise<LineageRead<AssetItem>> {
  const answer = await read<unknown>(
    `/assets/${encodeURIComponent(assetId)}`,
    'getLineageFile',
    signal,
  )
  if (answer.status !== 'ok') return answer
  const parsed = assetItemSchema.safeParse(answer.data)
  if (parsed.success)
    return { status: 'ok', data: mapOutputFileToAssetItem(parsed.data) }
  reportError(parsed.error, {
    surface: 'assets',
    errorType: 'failure_parsing_lineage_file',
  })
  return { status: 'failed' }
}

/**
 * Queues one ZIP of these files' history. An abort only silences a failure:
 * the request still finishes, so the caller always learns a queued task's id.
 */
export async function startHistoryExport(
  assetIds: string[],
  signal: AbortSignal,
): Promise<LineageRead<AssetDownloadResponse>> {
  const body: CreateLineageTraceExportData['body'] = { asset_ids: assetIds }
  try {
    const auth = await requestAuth({ inSelectedProject: false })
    const response = await ingestApiClient.post<AssetDownloadResponse>(
      ingestApiUrl('/assets/lineage/export'),
      body,
      { ...auth, __skipStatusRetry: true },
    )
    return { status: 'ok', data: response.data }
  } catch (error) {
    if (signal.aborted) return { status: 'failed' }
    return refusedRead(
      error,
      'createLineageTraceExport',
      'error_exporting_asset_history',
    )
  }
}
