import { JobsAuthSuppressedError } from '@comfyorg/api-client/jobs/jobsAuthBackoff'
import type { JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { reportError } from '@comfyorg/telemetry/reportError'
import { createSharedComposable, useEventListener } from '@vueuse/core'
import { computed, ref } from 'vue'

import { mapTaskOutputToAssetItem } from '@/platform/assets/adapters/outputAssetMappers'
import { parseAssetTimestamp } from '@/platform/assets/utils/assetTimestamp'
import { api } from '@/scripts/api'
import type { PagedList } from '@/utils/pagedList'
import { isAbortError } from '@/utils/typeGuardUtil'

function mapHistoryToAssets(historyItems: JobListItem[]): AssetItem[] {
  const assetItems: AssetItem[] = []

  for (const job of historyItems) {
    if (job.status !== 'completed' || !job.preview_output) continue

    const task = new TaskItemImpl(job)
    if (!task.previewOutput) continue

    const assetItem = mapTaskOutputToAssetItem(task, task.previewOutput)
    assetItem.user_metadata = {
      ...assetItem.user_metadata,
      outputCount:
        task.previewableOutputsCount ??
        task.outputsCount ??
        task.previewableOutputs.length,
      allOutputs: task.previewableOutputs,
      can_delete: job.can_delete,
    }
    assetItems.push(assetItem)
  }

  return assetItems.sort(
    (a, b) =>
      parseAssetTimestamp(b.created_at) - parseAssetTimestamp(a.created_at),
  )
}

const BATCH_SIZE = 200
const MAX_HISTORY_ITEMS = 1000

function reportHistoryFailure(err: unknown) {
  if (isAbortError(err) || err instanceof JobsAuthSuppressedError) return
  reportError(err, {
    errorType: 'failure_loading_job_history',
    surface: 'assets',
  })
}

export const useJobOutputHistory = createSharedComposable(
  (): PagedList<AssetItem> => {
    const historyOffset = ref(0)
    const hasMoreHistory = ref(true)
    const isLoadingMore = ref(false)
    const historyAssets = ref<AssetItem[]>([])

    const fetchHistoryAssets = async (
      loadMore = false,
    ): Promise<AssetItem[]> => {
      const offset = loadMore ? historyOffset.value : 0
      const history = await api.getHistory(BATCH_SIZE, {
        offset,
        throwOnError: true,
      })
      const newAssets = mapHistoryToAssets(history)
      const items = loadMore ? [...historyAssets.value] : []
      const loadedIds = new Set(items.map(({ id }) => id))

      for (const asset of newAssets) {
        if (loadedIds.has(asset.id)) continue
        loadedIds.add(asset.id)

        const assetTime = parseAssetTimestamp(asset.created_at)
        const insertIndex = items.findIndex(
          (item) => parseAssetTimestamp(item.created_at) < assetTime,
        )
        if (insertIndex === -1) items.push(asset)
        else items.splice(insertIndex, 0, asset)
      }

      historyOffset.value = offset + BATCH_SIZE
      hasMoreHistory.value = history.length === BATCH_SIZE
      return items.slice(0, MAX_HISTORY_ITEMS)
    }

    const historyLoading = ref(false)
    let historyQueue = Promise.resolve()
    let refreshPromise: Promise<void> | undefined
    let loadMorePromise: Promise<boolean> | undefined
    let refreshRequest = 0

    const doUpdateHistory = async () => {
      historyLoading.value = true
      try {
        let refreshedRequest: number
        do {
          refreshedRequest = refreshRequest
          try {
            historyAssets.value = await fetchHistoryAssets(false)
          } catch (err) {
            reportHistoryFailure(err)
          }
        } while (refreshedRequest !== refreshRequest)
      } finally {
        historyLoading.value = false
      }
    }

    const updateHistory = () => {
      refreshRequest++
      if (!refreshPromise) {
        refreshPromise = historyQueue.then(doUpdateHistory).finally(() => {
          refreshPromise = undefined
        })
        historyQueue = refreshPromise
      }
      return refreshPromise
    }

    const doLoadMoreHistory = async () => {
      isLoadingMore.value = true
      try {
        historyAssets.value = await fetchHistoryAssets(true)
        return true
      } catch (err) {
        reportHistoryFailure(err)
        return false
      } finally {
        isLoadingMore.value = false
      }
    }

    const loadMoreHistory = () => {
      if (!loadMorePromise) {
        const operation = historyQueue.then(() =>
          hasMoreHistory.value ? doLoadMoreHistory() : false,
        )
        loadMorePromise = operation.finally(() => {
          loadMorePromise = undefined
        })
        historyQueue = operation.then(() => undefined)
      }
      return loadMorePromise
    }

    const outputAssets = {
      hasMore: hasMoreHistory,
      invalidate: updateHistory,
      isLoading: computed(() => historyLoading.value || isLoadingMore.value),
      items: historyAssets,
      loadMore: loadMoreHistory,
      loadNew: updateHistory,
    }
    useEventListener(api, 'execution_success', updateHistory)
    void loadMoreHistory()
    return outputAssets
  },
)
