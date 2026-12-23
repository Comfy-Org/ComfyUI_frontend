import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { useAsyncState } from '@vueuse/core'
import type { ComputedRef } from 'vue'
import { computed, toValue, watchEffect } from 'vue'

import { useJobOutputHistory } from '@/platform/assets/composables/useJobOutputHistory'
import type { OutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { getJobDetail } from '@/platform/queue/services/jobOutputCache'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { flattenNodeOutput } from '@/renderer/extensions/linearMode/flattenNodeOutput'
import { useLinearOutputStore } from '@/renderer/extensions/linearMode/linearOutputStore'
import { api } from '@/scripts/api'
import { useAppModeStore } from '@/stores/appModeStore'
import { useExecutionStore } from '@/stores/executionStore'
import { WrappedList } from '@/utils/pagedList'
import type { PagedList } from '@/utils/pagedList'

export function useOutputHistory(): {
  outputs: PagedList<AssetItem>
  allOutputs: (item?: AssetItem) => AugmentedResultItem[]
  selectFirstHistory: () => void
  mayBeActiveWorkflowPending: ComputedRef<boolean>
  isWorkflowActive: ComputedRef<boolean>
  cancelActiveWorkflowJobs: () => Promise<void>
} {
  const history = useJobOutputHistory()
  const linearStore = useLinearOutputStore()
  const workflowStore = useWorkflowStore()
  const executionStore = useExecutionStore()
  const appModeStore = useAppModeStore()
  const queueStore = useQueueStore()

  function matchesActiveWorkflow(task: { jobId: string | number }): boolean {
    const path = workflowStore.activeWorkflow?.path
    if (!path) return false
    return (
      executionStore.jobIdToSessionWorkflowPath.get(String(task.jobId)) === path
    )
  }

  function hasActiveWorkflowJobs(): boolean {
    if (!workflowStore.activeWorkflow?.path) return false
    return queueStore.runningTasks.some(matchesActiveWorkflow)
  }

  const mayBeActiveWorkflowPending = computed(() => {
    if (linearStore.activeWorkflowInProgressItems.length > 0) return false
    return hasActiveWorkflowJobs()
  })

  const isWorkflowActive = computed(
    () =>
      linearStore.activeWorkflowInProgressItems.length > 0 ||
      hasActiveWorkflowJobs(),
  )

  function filterByOutputNodes(
    items: AugmentedResultItem[],
  ): AugmentedResultItem[] {
    const nodeIds = appModeStore.selectedOutputs
    if (!nodeIds.length) return []
    return items.filter((r) =>
      nodeIds.some((id) => String(id) === String(r.nodeId)),
    )
  }

  const outputs = new WrappedList(history, (items) => {
    const path = workflowStore.activeWorkflow?.path
    if (!path) return []

    const pathMap = executionStore.jobIdToSessionWorkflowPath

    return items.filter((asset) => {
      const m = getOutputAssetMetadata(asset.user_metadata)
      return m ? pathMap.get(m.jobId) === path : false
    })
  })

  const resolvedCache = linearStore.resolvedOutputsCache
  // Keep streamed results only for this exact history publication while its
  // descriptors are unavailable. A replaced source cannot reuse them.
  const streamedFallbacks = new WeakMap<
    NonNullable<ReturnType<typeof history.getOutputObserver>>,
    AugmentedResultItem[]
  >()
  const asyncRefs = new Map<
    string,
    ReturnType<typeof useAsyncState<AugmentedResultItem[]>>['state']
  >()

  function allOutputs(item?: AssetItem): AugmentedResultItem[] {
    if (!item?.id) return []

    const user_metadata = getOutputAssetMetadata(item.user_metadata)
    if (!user_metadata) return []

    const observe = history.getOutputObserver(user_metadata)
    if (!observe) {
      const cached = resolvedCache.get(item.id)
      if (cached) return filterByOutputNodes(cached)
    }

    const current = getInProgressOutputs(user_metadata.jobId)
    if (observe) {
      const resolved = observe()
      if (resolved) {
        streamedFallbacks.delete(observe)
        return filterByOutputNodes([...resolved].reverse())
      }
      if (current.length) streamedFallbacks.set(observe, current)
      return filterByOutputNodes(
        streamedFallbacks.get(observe) ??
          [...(user_metadata.allOutputs ?? [])].reverse(),
      )
    }
    if (current.length) {
      resolvedCache.set(item.id, current)
      return filterByOutputNodes(current)
    }
    return filterByOutputNodes(resolveLegacyOutputs(item.id, user_metadata))
  }

  function getInProgressOutputs(jobId: string) {
    if (!linearStore.pendingResolve.has(jobId)) return []
    return linearStore.inProgressItems.flatMap((item) =>
      item.jobId === jobId && item.output ? [item.output] : [],
    )
  }

  function resolveLegacyOutputs(itemId: string, metadata: OutputAssetMetadata) {
    if (
      metadata.allOutputs?.length &&
      (!metadata.outputCount ||
        metadata.outputCount <= metadata.allOutputs.length)
    ) {
      const reversed = [...metadata.allOutputs].reverse()
      resolvedCache.set(itemId, reversed)
      return reversed
    }

    const existing = asyncRefs.get(itemId)
    if (existing) return existing.value

    const outputRef = useAsyncState(
      getJobDetail(metadata.jobId).then((jobDetail) => {
        if (!jobDetail?.outputs) return []
        const results = Object.entries(jobDetail.outputs)
          .flatMap(flattenNodeOutput)
          .reverse()
        resolvedCache.set(itemId, results)
        return results
      }),
      [],
    ).state
    asyncRefs.set(itemId, outputRef)
    return outputRef.value
  }

  function selectFirstHistory() {
    const first = toValue(outputs.items).at(0)
    if (first) {
      linearStore.selectAsLatest(`history:${first.id}:0`)
    } else {
      linearStore.selectAsLatest(null)
    }
  }

  watchEffect(() => {
    if (linearStore.pendingResolve.size === 0) return
    for (const jobId of linearStore.pendingResolve) {
      const asset = toValue(outputs.items).find((a) => {
        const m = getOutputAssetMetadata(a.user_metadata)
        return m?.jobId === jobId
      })
      if (!asset) continue
      const metadata = getOutputAssetMetadata(asset.user_metadata)
      const observe = metadata && history.getOutputObserver(metadata)
      // Do not absorb streamed items until the shared history source has
      // published, rather than mistaking a preview for a complete result.
      const results = allOutputs(asset)
      const loaded = results.length > 0 && (!observe || observe() !== undefined)
      if (loaded) {
        linearStore.resolveIfReady(jobId, true)
        if (!linearStore.selectedId) selectFirstHistory()
      }
    }
  })

  async function cancelActiveWorkflowJobs() {
    if (!workflowStore.activeWorkflow?.path) return

    if (queueStore.runningTasks.some(matchesActiveWorkflow)) {
      void useCommandStore().execute('Comfy.Interrupt')
    } else {
      for (const task of queueStore.pendingTasks) {
        if (matchesActiveWorkflow(task)) {
          await api.deleteItem('queue', task.jobId)
          break
        }
      }
    }
  }

  return {
    outputs,
    allOutputs,
    selectFirstHistory,
    mayBeActiveWorkflowPending,
    isWorkflowActive,
    cancelActiveWorkflowJobs,
  }
}
