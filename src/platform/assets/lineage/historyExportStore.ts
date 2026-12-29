import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import type { QueuedExport } from '@/platform/assets/lineage/exportHistory'
import {
  exportFailureText,
  finishHistoryExport,
  queueHistoryExport,
} from '@/platform/assets/lineage/exportHistory'
import { trackLineageExportEnded } from '@/platform/assets/lineage/lineageTelemetry'
import type { TaskId } from '@/platform/tasks/services/taskService'
import { createToastId } from '@/types/toastId'

interface RunningExport {
  taskId: TaskId
  fileCount: number
  request: AbortController
}

const NOTICE_MS = 3000

/** Exports of several files' history that keep running while the user works. */
export const useHistoryExportStore = defineStore('historyExport', () => {
  const running = shallowRef<RunningExport[]>([])
  const isPanelExpanded = ref(true)
  const toast = useToast()
  const failureToastId = createToastId()

  function find(taskId: TaskId) {
    return running.value.find((entry) => entry.taskId === taskId)
  }

  function forget(taskId: TaskId) {
    running.value = running.value.filter((entry) => entry.taskId !== taskId)
  }

  function announceCanceled() {
    toast.info(t('assetLineage.export.canceled'), { duration: NOTICE_MS })
  }

  async function follow(queued: QueuedExport, fileCount: number) {
    const { taskId } = queued
    const request = new AbortController()
    running.value = [...running.value, { taskId, fileCount, request }]
    const outcome = await finishHistoryExport(queued, request.signal)
    if (request.signal.aborted) return
    forget(taskId)
    if (outcome.status === 'canceled') {
      announceCanceled()
      return
    }
    trackLineageExportEnded(outcome.status)
    if (outcome.status === 'failed') {
      toast.error(exportFailureText(outcome), { id: failureToastId })
      return
    }
    toast.success(t('assetLineage.export.downloaded'), { duration: NOTICE_MS })
  }

  /** Resolves to whether the server took the export; it then runs on its own. */
  async function start(
    assetIds: string[],
    signal: AbortSignal,
  ): Promise<boolean> {
    toast.dismiss(failureToastId)
    signal.addEventListener('abort', announceCanceled, { once: true })
    const started = await queueHistoryExport(assetIds, signal)
    if (started.status === 'canceled') return false
    if (started.status !== 'queued') {
      trackLineageExportEnded(started.status)
      toast.error(exportFailureText(started), { id: failureToastId })
      return false
    }
    isPanelExpanded.value = true
    if (!find(started.queued.taskId))
      void follow(started.queued, assetIds.length)
    return true
  }

  function cancel(taskId: TaskId) {
    const entry = find(taskId)
    if (!entry) return
    entry.request.abort()
    forget(taskId)
    announceCanceled()
  }

  /** Folds the progress panel, which shows above dialogs, off their buttons. */
  function makeRoomForDialog() {
    isPanelExpanded.value = false
  }

  return { running, isPanelExpanded, start, cancel, makeRoomForDialog }
})
