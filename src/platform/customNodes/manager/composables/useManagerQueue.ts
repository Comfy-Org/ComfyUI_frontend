import { useEventListener } from '@vueuse/core'
import { pickBy } from 'es-toolkit/compat'
import type { Ref } from 'vue'
import { computed, ref } from 'vue'

import { t } from '@/i18n'
import { useToast } from '@/components/ui/toast/toastStore'
import { useApp } from '@/scripts/appInstance'
import { normalizePackKeys } from '@/platform/customNodes/manager/utils/packUtils'
import type { components } from '@comfyorg/api-client/generatedManagerTypes'

type ManagerTaskHistory = Record<
  string,
  components['schemas']['TaskHistoryItem']
>
type ManagerTaskQueue = components['schemas']['TaskStateMessage']
type ManagerWsTaskDoneMsg = components['schemas']['MessageTaskDone']
type ManagerWsTaskStartedMsg = components['schemas']['MessageTaskStarted']
type QueueTaskItem = components['schemas']['QueueTaskItem']
type HistoryTaskItem = components['schemas']['TaskHistoryItem']
type Task = QueueTaskItem | HistoryTaskItem

const MANAGER_WS_TASK_DONE_NAME = 'cm-task-completed'
const MANAGER_WS_TASK_STARTED_NAME = 'cm-task-started'

export const useManagerQueue = (
  taskHistory: Ref<ManagerTaskHistory>,
  taskQueue: Ref<ManagerTaskQueue>,
  installedPacks: Ref<Record<string, unknown>>,
) => {
  const toast = useToast()

  const maxHistoryItems = ref(64)
  const isLoading = ref(false)
  const isProcessing = ref(false)

  const currentQueueLength = computed(
    () =>
      taskQueue.value.running_queue.length +
      taskQueue.value.pending_queue.length,
  )

  const updateProcessingState = (): void => {
    isProcessing.value = currentQueueLength.value > 0
  }

  const allTasksDone = computed(() => currentQueueLength.value === 0)
  const historyCount = computed(() => Object.keys(taskHistory.value).length)

  const isTaskFromThisClient = (task: Task): boolean =>
    task.client_id === useApp().api.clientId

  const isHistoryTaskFromThisClient = (task: HistoryTaskItem): boolean =>
    task.client_id === useApp().api.clientId

  const filterQueueByClientId = (tasks: QueueTaskItem[]): QueueTaskItem[] =>
    tasks.filter(isTaskFromThisClient)

  const filterHistoryByClientId = (history: ManagerTaskHistory) =>
    pickBy(history, isHistoryTaskFromThisClient)

  const updateTaskState = (state: ManagerTaskQueue) => {
    taskQueue.value.running_queue = filterQueueByClientId(state.running_queue)
    taskQueue.value.pending_queue = filterQueueByClientId(state.pending_queue)
    taskHistory.value = filterHistoryByClientId(state.history)

    installedPacks.value = normalizePackKeys(state.installed_packs)
    updateProcessingState()
  }

  const cleanupTaskDoneListener = useEventListener(
    useApp().api,
    MANAGER_WS_TASK_DONE_NAME,
    (event: CustomEvent<ManagerWsTaskDoneMsg>) => {
      if (event.type === MANAGER_WS_TASK_DONE_NAME) {
        const { ui_id: taskId, state, status, result } = event.detail
        const wasCompleted = Object.hasOwn(taskHistory.value, taskId)
        const completedTask = state.history[taskId]
        updateTaskState(state)
        if (
          Object.hasOwn(state.history, taskId) &&
          (status ?? completedTask.status)?.status_str === 'error' &&
          isHistoryTaskFromThisClient(completedTask) &&
          !wasCompleted
        ) {
          toast.error(t('g.error'), { description: result })
        }
      }
    },
  )

  const cleanupTaskStartedListener = useEventListener(
    useApp().api,
    MANAGER_WS_TASK_STARTED_NAME,
    (event: CustomEvent<ManagerWsTaskStartedMsg>) => {
      if (event.type === MANAGER_WS_TASK_STARTED_NAME) {
        updateTaskState(event.detail.state)
      }
    },
  )

  const cleanup = () => {
    cleanupTaskDoneListener()
    cleanupTaskStartedListener()

    isProcessing.value = false
    isLoading.value = false
  }

  return {
    isLoading,
    isProcessing,
    maxHistoryItems,

    allTasksDone,
    historyCount,
    currentQueueLength,

    updateTaskState,
    cleanup,
  }
}
