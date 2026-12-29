import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { startHistoryExport } from '@/platform/assets/lineage/assetLineageApi'
import {
  exportFailureText,
  finishHistoryExport,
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

  async function follow(taskId: TaskId, fileCount: number) {
    const request = new AbortController()
    running.value = [...running.value, { taskId, fileCount, request }]
    const outcome = await finishHistoryExport(taskId, request.signal)
    if (outcome.status === 'canceled') return
    forget(taskId)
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
    const started = await startHistoryExport(assetIds, signal)
    if (signal.aborted) {
      announceCanceled()
      return false
    }
    if (started.status !== 'ok') {
      trackLineageExportEnded(
        started.status === 'limited' ? 'limited' : 'failed',
      )
      toast.error(exportFailureText(started), { id: failureToastId })
      return false
    }
    const { task_id: taskId } = started.data
    isPanelExpanded.value = true
    if (!find(taskId)) void follow(taskId, assetIds.length)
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
