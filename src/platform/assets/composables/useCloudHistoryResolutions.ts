import type { AssetItem } from '@comfyorg/assets-core/schema'
import { reportError } from '@comfyorg/telemetry/reportError'
import { onScopeDispose, ref, toValue, watch } from 'vue'

import { resolveOutputAssetResolution } from '@/platform/assets/adapters/outputAssetResolver'
import { getHistoryOutputSource } from '@/platform/assets/composables/historyOutputRequests'
import type { OutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import type { PagedList } from '@/utils/pagedList'

const INITIAL_RETRY_DELAY_MS = 1_000
const MAX_RETRY_DELAY_MS = 30_000
const MAX_INCOMPLETE_ATTEMPTS = 6

type Resolution = {
  asset: AssetItem
  outputs: unknown
  complete: boolean
  attempts: number
  retryAt: number
}

function sourceOutputs(metadata: OutputAssetMetadata | null) {
  return metadata && getHistoryOutputSource(metadata)?.outputs.value
}

/**
 * Resolves each history job into its output assets. A complete resolution is
 * kept until the job's asset or outputs change; a partial one keeps its last
 * usable items and is retried on later refreshes with a capped backoff.
 */
export function useCloudHistoryResolutions(history: PagedList<AssetItem>) {
  const resolvedAssets = ref<Partial<Record<string, AssetItem[]>>>({})
  const resolutions = new Map<string, Resolution>()
  onScopeDispose(() => resolutions.clear())

  function shouldResolve(asset: AssetItem, jobId: string, now: number) {
    const state = resolutions.get(jobId)
    if (!state || state.asset !== asset) return true
    // An in-flight resolution reads the outputs its own load publishes.
    if (state.retryAt === Infinity) return false
    const metadata = getOutputAssetMetadata(asset.user_metadata)
    if (state.outputs !== sourceOutputs(metadata)) return true
    if (state.complete) return false
    return state.attempts < MAX_INCOMPLETE_ATTEMPTS && now >= state.retryAt
  }

  function settle(jobId: string, state: Resolution, complete: boolean) {
    state.complete = complete
    state.outputs = sourceOutputs(
      getOutputAssetMetadata(state.asset.user_metadata),
    )
    state.retryAt =
      Date.now() +
      Math.min(
        INITIAL_RETRY_DELAY_MS * 2 ** (state.attempts - 1),
        MAX_RETRY_DELAY_MS,
      )
    return resolutions.get(jobId) === state
  }

  function resolve(asset: AssetItem, metadata: OutputAssetMetadata) {
    const { jobId } = metadata
    const previous = resolutions.get(jobId)
    const state: Resolution = {
      asset,
      outputs: sourceOutputs(metadata),
      complete: false,
      attempts: previous?.asset === asset ? previous.attempts + 1 : 1,
      retryAt: Infinity,
    }
    const previousMetadata = getOutputAssetMetadata(
      previous?.asset.user_metadata,
    )
    const source = getHistoryOutputSource(metadata)
    const samePublication =
      previous?.asset === asset ||
      (source !== undefined &&
        previousMetadata !== null &&
        getHistoryOutputSource(previousMetadata) === source)
    resolutions.set(jobId, state)
    if (!samePublication) delete resolvedAssets.value[jobId]
    void resolveOutputAssetResolution(metadata, {
      createdAt: asset.created_at,
      fallbackItems: samePublication ? resolvedAssets.value[jobId] : undefined,
    })
      .then(({ items, complete }) => {
        if (!settle(jobId, state, complete)) return
        if (toValue(history.items).includes(asset)) {
          resolvedAssets.value[jobId] = items
        }
      })
      .catch((error: unknown) => {
        if (!settle(jobId, state, false)) return
        reportError(error, {
          errorType: 'failure_loading_job_history',
          surface: 'assets',
        })
      })
  }

  watch(
    () => {
      const items = toValue(history.items)
      return [
        items,
        toValue(history.isLoading),
        ...items.map((asset) =>
          sourceOutputs(getOutputAssetMetadata(asset.user_metadata)),
        ),
      ] as const
    },
    ([items]) => {
      const currentIds = new Set<string>()
      const now = Date.now()
      for (const asset of items) {
        const metadata = getOutputAssetMetadata(asset.user_metadata)
        if (!metadata?.jobId) continue
        currentIds.add(metadata.jobId)
        if (shouldResolve(asset, metadata.jobId, now)) resolve(asset, metadata)
      }
      for (const jobId of resolutions.keys()) {
        if (currentIds.has(jobId)) continue
        resolutions.delete(jobId)
        delete resolvedAssets.value[jobId]
      }
    },
    { immediate: true },
  )

  return resolvedAssets
}
