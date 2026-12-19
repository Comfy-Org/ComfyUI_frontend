import { useDocumentVisibility, useEventListener, whenever } from '@vueuse/core'
import { defineStore } from 'pinia'
import { v4 as uuidv4 } from 'uuid'
import { computed, ref, watch } from 'vue'

import { t } from '@/i18n'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useCachedRequest } from '@/composables/useCachedRequest'
import { useServerLogs } from '@/platform/customNodes/manager/services/useServerLogs'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useToast } from '@/components/ui/toast/toastStore'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import { useComfyRegistryService } from '@/services/comfyRegistryService'
import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'

import { normalizePackKeys } from '@/platform/customNodes/manager/utils/packUtils'
import { useManagerQueue } from '@/platform/customNodes/manager/composables/useManagerQueue'
import { useManagerState } from '@/platform/customNodes/manager/composables/useManagerState'
import { useComfyManagerService } from '@/platform/customNodes/manager/services/comfyManagerService'
import type {
  ReservedAction,
  ReservedActions,
  ReservedActionsResponse
} from '@/platform/customNodes/manager/services/comfyManagerService'
import { COMFYUI_RESERVED_KEY } from '@/platform/customNodes/manager/types/comfyManagerTypes'
import type {
  NodePackId,
  RegistryPack,
  TaskLog
} from '@/platform/customNodes/manager/types/comfyManagerTypes'
import type { components } from '@comfyorg/api-client/generatedManagerTypes'
import { versionStatusFilters } from '@/platform/customNodes/manager/utils/nodePackVersionUtil'

type InstallPackParams = components['schemas']['InstallPackParams']
type InstalledPacksResponse = components['schemas']['InstalledPacksResponse']
type ManagerPackInfo = components['schemas']['ManagerPackInfo']
type ManagerPackInstalled = components['schemas']['ManagerPackInstalled']
type ManagerTaskHistory = Record<
  string,
  components['schemas']['TaskHistoryItem']
>
type ManagerTaskQueue = components['schemas']['TaskStateMessage']
type UpdateAllPacksParams = components['schemas']['UpdateAllPacksParams']
type ManagerTaskMessage = (
  | components['schemas']['MessageTaskStarted']
  | components['schemas']['MessageTaskDone']
) & { state: { reserved_packs?: ReservedActions } }

const reservedActionLabelKeys: Record<ReservedAction['kind'], string> = {
  install: 'manager.reserved.install',
  reinstall: 'manager.reserved.reinstall',
  uninstall: 'manager.reserved.uninstall',
  update: 'manager.reserved.update',
  fix: 'manager.reserved.fix',
  enable: 'manager.reserved.enable',
  disable: 'manager.reserved.disable',
  'update-comfyui': 'manager.reserved.comfyuiUpdate',
  'switch-comfyui': 'manager.reserved.comfyuiSwitch'
}

function isTaskForRequest(taskId: string, requestId: string) {
  return taskId === requestId || taskId.startsWith(`${requestId}_`)
}

/**
 * Store for state of installed node packs
 */
export const useComfyManagerStore = defineStore('comfyManager', () => {
  const managerService = useComfyManagerService()
  const toast = useToast()

  const installedPacks = ref<InstalledPacksResponse>({})
  const enabledPacksIds = ref<Set<NodePackId>>(new Set())
  const disabledPacksIds = ref<Set<NodePackId>>(new Set())
  const installedPacksIds = ref<Set<NodePackId>>(new Set())
  const installingPacksIds = ref<Set<NodePackId>>(new Set())
  const updatingPacksIds = ref<Set<NodePackId>>(new Set())
  const isStale = ref(true)
  const taskLogs = ref<TaskLog[]>([])
  const succeededTasksLogs = ref<TaskLog[]>([])
  const failedTasksLogs = ref<TaskLog[]>([])

  const serverTaskHistory = ref<ManagerTaskHistory>({})
  const requestFailures = ref<ManagerTaskHistory>({})
  const taskHistory = computed(() => ({
    ...requestFailures.value,
    ...serverTaskHistory.value
  }))
  const queueError = ref<string | null>(null)
  const succeededTasksIds = ref<string[]>([])
  const failedTasksIds = ref<string[]>([])
  const taskQueue = ref<ManagerTaskQueue>({
    history: {},
    running_queue: [],
    pending_queue: [],
    installed_packs: {}
  })

  const taskIdToPackId = ref(new Map<string, NodePackId>())

  const logStreams = new Map<string, () => Promise<void>>()
  const releaseLogStream = async (stop: () => Promise<void>) => {
    try {
      await stop()
    } catch (error) {
      reportError(error, {
        surface: 'platform',
        errorType: 'failure_stopping_task_log_stream'
      })
    }
  }
  const stopLogStream = (taskId: string) => {
    const stop = logStreams.get(taskId)
    if (!stop) return
    logStreams.delete(taskId)
    void releaseLogStream(stop)
  }
  const stopFinishedLogStreams = (
    taskId: string,
    state: components['schemas']['MessageTaskDone']['state']
  ) => {
    const unfinished = [...state.running_queue, ...state.pending_queue]
    for (const requestId of logStreams.keys()) {
      if (
        isTaskForRequest(taskId, requestId) &&
        !unfinished.some((task) => isTaskForRequest(task.ui_id, requestId))
      ) {
        stopLogStream(requestId)
      }
    }
  }

  const managerQueue = useManagerQueue(
    serverTaskHistory,
    taskQueue,
    installedPacks
  )
  const pendingRequests = ref(
    new Map<string, 'submitting' | 'queued' | 'confirmed'>()
  )
  let queueStartRequest = 0
  const isProcessingTasks = computed(
    () =>
      managerQueue.isProcessing.value ||
      pendingRequests.value.size > 0 ||
      updatingPacksIds.value.size > 0
  )

  const { flags } = useFeatureFlags()
  const supportsReservedActions = computed(
    () => flags.supportsManagerReservedActions
  )
  const { isNewManagerUI } = useManagerState()
  const canReadReservedActions = computed(
    () => supportsReservedActions.value && isNewManagerUI.value
  )
  const featureFlagsArrivals = ref(0)
  const reservedActions = ref<ReservedActions>({})
  const hasReservedActions = computed(
    () => Object.keys(reservedActions.value).length > 0
  )
  const reservedFailuresShownFor = useSafeLocalStorage(
    'Comfy.Manager.ReservedActionFailuresShownFor',
    ''
  )

  async function refreshReservedActions() {
    if (!canReadReservedActions.value) return
    const response = await managerService.getReservedActions()
    if (response) receiveReservedActions(response)
  }

  function receiveReservedActions(response: ReservedActionsResponse) {
    if (!canReadReservedActions.value) return
    reservedActions.value = response.reserved
    const appliedAt = response.last_applied_at
    if (!appliedAt || appliedAt === reservedFailuresShownFor.value) return
    reservedFailuresShownFor.value = appliedAt
    for (const [id, result] of Object.entries(response.last_result)) {
      if (result.status !== 'error') continue
      const name = id === COMFYUI_RESERVED_KEY ? 'ComfyUI' : id
      toast.error(t('manager.reserved.applyFailed', { id: name }), {
        description: result.msg
      })
    }
  }

  useEventListener(api, 'feature_flags', () => {
    featureFlagsArrivals.value++
  })
  watch(
    [canReadReservedActions, featureFlagsArrivals],
    ([canRead]) => {
      if (canRead) void refreshReservedActions()
      else reservedActions.value = {}
    },
    { immediate: true }
  )
  watch(useDocumentVisibility(), (visibility) => {
    if (visibility === 'visible') void refreshReservedActions()
  })

  function getReservedKey(packId: NodePackId | undefined) {
    if (!packId) return
    return [packId, packId.toLowerCase()].find((key) =>
      Object.hasOwn(reservedActions.value, key)
    )
  }

  function getReservedAction(
    packId: NodePackId | undefined
  ): ReservedAction | undefined {
    const key = getReservedKey(packId)
    return key === undefined ? undefined : reservedActions.value[key]
  }

  function getReservedActionLabel(packId: NodePackId | undefined) {
    const action = getReservedAction(packId)
    if (!action) return
    if (
      (action.kind === 'install' || action.kind === 'enable') &&
      action.version &&
      action.version !== 'unknown' &&
      isEnabledPackId(packId)
    )
      return t('manager.reserved.switchVersion', { version: action.version })
    return t(reservedActionLabelKeys[action.kind], { version: action.version })
  }

  async function cancelReservation(packId: NodePackId) {
    const response = await managerService.cancelReservation(
      getReservedKey(packId) ?? packId
    )
    if (response) {
      reservedActions.value = response.reserved
      return
    }
    const message = managerService.error.value ?? t('g.unknownError')
    await refreshReservedActions()
    if (getReservedAction(packId)) {
      toast.error(t('g.error'), { description: message })
    }
  }

  useEventListener(
    useApp().api,
    ['cm-task-started', 'cm-task-completed'],
    (event: CustomEvent<ManagerTaskMessage>) => {
      const reservedPacks = event.detail.state.reserved_packs
      if (supportsReservedActions.value && reservedPacks) {
        reservedActions.value = reservedPacks
      }
    }
  )

  useEventListener(
    useApp().api,
    ['cm-task-started', 'cm-task-completed'],
    (event: CustomEvent<ManagerTaskMessage>) => {
      const { ui_id: taskId, state } = event.detail
      const observedIds = [
        ...state.running_queue.map((task) => task.ui_id),
        ...state.pending_queue.map((task) => task.ui_id),
        ...Object.keys(state.history)
      ]
      for (const id of observedIds) {
        delete requestFailures.value[id]
      }
      for (const [requestId, requestState] of pendingRequests.value) {
        if (
          requestState === 'confirmed' ||
          observedIds.some((id) => isTaskForRequest(id, requestId))
        ) {
          pendingRequests.value.delete(requestId)
        }
      }
      if (event.type === 'cm-task-completed') {
        const packId = taskIdToPackId.value.get(taskId)
        if (packId) installingPacksIds.value.delete(packId)
        taskIdToPackId.value.delete(taskId)
        stopFinishedLogStreams(taskId, state)
      }
      if (
        managerQueue.currentQueueLength.value > 0 ||
        !isProcessingTasks.value
      ) {
        queueError.value = null
      }
    }
  )

  const setStale = () => {
    isStale.value = true
  }

  function isTaskFailed(requestId: string) {
    return failedTasksIds.value.some((id) => isTaskForRequest(id, requestId))
  }

  function isTaskInProgress(requestId: string) {
    return (
      pendingRequests.value.has(requestId) ||
      [...taskQueue.value.running_queue, ...taskQueue.value.pending_queue].some(
        (task) => isTaskForRequest(task.ui_id, requestId)
      )
    )
  }

  const partitionTaskLogs = () => {
    const successTaskLogs: TaskLog[] = []
    const failTaskLogs: TaskLog[] = []
    for (const log of taskLogs.value) {
      if (isTaskFailed(log.taskId)) {
        failTaskLogs.push(log)
      } else {
        successTaskLogs.push(log)
      }
    }
    succeededTasksLogs.value = successTaskLogs
    failedTasksLogs.value = failTaskLogs
  }

  const partitionTasks = () => {
    const successTasksIds = []
    const failTasksIds = []
    for (const task of Object.values(taskHistory.value)) {
      if (task.status?.status_str === 'success') {
        successTasksIds.push(task.ui_id)
      } else if (task.status?.status_str !== 'skip') {
        failTasksIds.push(task.ui_id)
      }
    }
    succeededTasksIds.value = successTasksIds
    failedTasksIds.value = failTasksIds
  }

  whenever(
    taskHistory,
    () => {
      partitionTasks()
      partitionTaskLogs()
    },
    { deep: true }
  )

  const getPackId = (pack: ManagerPackInstalled) => pack.cnr_id || pack.aux_id

  const isInstalledPackId = (packName: NodePackId | undefined): boolean =>
    !!packName && installedPacksIds.value.has(packName)

  const isEnabledPackId = (packName: NodePackId | undefined): boolean =>
    !!packName &&
    isInstalledPackId(packName) &&
    enabledPacksIds.value.has(packName)

  const isInstallingPackId = (packName: NodePackId | undefined): boolean =>
    !!packName &&
    (installingPacksIds.value.has(packName) ||
      updatingPacksIds.value.has(packName))

  const packsToIdSet = (packs: ManagerPackInstalled[]) =>
    packs.reduce((acc, pack) => {
      const id = pack.cnr_id || pack.aux_id
      if (id) acc.add(id)
      return acc
    }, new Set<NodePackId>())

  /**
   * A pack is disabled if there is a disabled entry and no corresponding
   * enabled entry. If `packname@1.0.2` is disabled, but `packname@1.0.3` is
   * enabled, then `packname` is considered enabled.
   *
   * @example
   * installedPacks = {
   *   "packname@1_0_2": { enabled: false, cnr_id: "packname" },
   *   "packname": { enabled: true, cnr_id: "packname" }
   * }
   * isDisabled("packname") // false
   *
   * installedPacks = {
   *   "packname@1_0_2": { enabled: false, cnr_id: "packname" },
   * }
   * isDisabled("packname") // true
   */
  const updateDisabledIds = (packs: ManagerPackInstalled[]) => {
    // Use temporary variables to avoid triggering reactivity
    const enabledIds = new Set<NodePackId>()
    const disabledIds = new Set<NodePackId>()

    for (const pack of packs) {
      const id = getPackId(pack)
      if (!id) continue

      const { enabled } = pack

      if (enabled) enabledIds.add(id)
      else disabledIds.add(id)

      // If pack in both (has a disabled and enabled version), remove from disabled
      const inBothSets = enabledIds.has(id) && disabledIds.has(id)
      if (inBothSets) disabledIds.delete(id)
    }

    enabledPacksIds.value = enabledIds
    disabledPacksIds.value = disabledIds
  }

  const updateInstalledIds = (packs: ManagerPackInstalled[]) => {
    installedPacksIds.value = packsToIdSet(packs)
  }

  const onPacksChanged = () => {
    const packs = Object.values(installedPacks.value)
    updateDisabledIds(packs)
    updateInstalledIds(packs)
  }

  watch(installedPacks, onPacksChanged, { deep: true })

  const refreshInstalledList = async () => {
    const packs = await managerService.listInstalledPacks()
    if (packs) {
      // Normalize pack keys to ensure consistent access
      installedPacks.value = normalizePackKeys(packs)
    }
    isStale.value = false
  }

  whenever(isStale, refreshInstalledList, { immediate: true })

  async function confirmQueuedRequests() {
    const queuedRequests = [...pendingRequests.value]
      .filter(([, state]) => state !== 'submitting')
      .map(([id]) => id)
    if (!queuedRequests.length) return true

    const runningQueue = taskQueue.value.running_queue
    const requestId = queueStartRequest
    const status = await managerService.getQueueStatus(
      api.clientId ?? api.initialClientId ?? 'unknown'
    )
    if (requestId !== queueStartRequest) return true
    if (status === null) return false

    const hasNewQueueState = taskQueue.value.running_queue !== runningQueue
    for (const id of queuedRequests) {
      if (status.total_count > 0 && !hasNewQueueState) {
        pendingRequests.value.set(id, 'confirmed')
      } else {
        pendingRequests.value.delete(id)
      }
    }
    return true
  }

  async function startQueue() {
    const requestId = ++queueStartRequest
    queueError.value = null
    const result = await managerService.startQueue()
    if (requestId !== queueStartRequest) return
    if (result !== null && (await confirmQueuedRequests())) return

    if (requestId === queueStartRequest && isProcessingTasks.value) {
      queueError.value = managerService.error.value ?? t('g.unknownError')
      toast.error(t('g.error'), { description: queueError.value })
    }
  }

  const enqueueTaskWithLogs = async (
    task: (taskId: string) => Promise<string | null>,
    taskName: string,
    packId?: NodePackId
  ) => {
    const taskId = uuidv4()
    const { logs, stopListening } = useServerLogs({
      ui_id: taskId,
      immediate: true
    })
    logStreams.set(taskId, stopListening)

    pendingRequests.value.set(taskId, 'submitting')
    taskLogs.value.push({ taskName, taskId, logs: logs.value, packId })
    partitionTaskLogs()

    const result = await task(taskId)
    if (result === null) {
      const packId = taskIdToPackId.value.get(taskId)
      if (packId) installingPacksIds.value.delete(packId)
      taskIdToPackId.value.delete(taskId)
      pendingRequests.value.delete(taskId)
      stopLogStream(taskId)
      const message = managerService.error.value ?? t('g.unknownError')
      toast.error(t('g.error'), { description: message })

      requestFailures.value[taskId] = {
        ui_id: taskId,
        client_id: api.clientId || 'unknown',
        kind: 'error',
        result: 'failed',
        status: {
          status_str: 'error',
          completed: false,
          messages: [message]
        },
        timestamp: new Date().toISOString()
      }
      return
    }
    if (pendingRequests.value.has(taskId)) {
      pendingRequests.value.set(taskId, 'queued')
    }
    await startQueue()
  }

  const installPack = useCachedRequest<InstallPackParams, void>(
    async (params: InstallPackParams, signal?: AbortSignal) => {
      if (!params.id || installingPacksIds.value.has(params.id)) return

      let actionDescription = t('g.installing')
      if (installedPacksIds.value.has(params.id)) {
        const installedPack = installedPacks.value[params.id]

        if (installedPack.ver !== params.selected_version) {
          actionDescription = t('manager.changingVersion', {
            from: installedPack.ver,
            to: params.selected_version
          })
        } else {
          actionDescription = t('g.enabling')
        }
      }

      installingPacksIds.value.add(params.id)
      const task = (taskId: string) => {
        taskIdToPackId.value.set(taskId, params.id)
        return managerService.installPack(params, taskId, signal)
      }
      await enqueueTaskWithLogs(
        task,
        `${actionDescription} ${params.id}`,
        params.id
      )
    },
    { maxSize: 1 }
  )

  async function switchPack(
    pack: RegistryPack & { id: NodePackId },
    policy: keyof typeof versionStatusFilters
  ) {
    const registry = useComfyRegistryService()
    const packName = pack.name ?? pack.id
    const versions = await registry.getPackVersions(pack.id, {
      statuses: versionStatusFilters[policy]
    })
    if (!isEnabledPackId(pack.id)) return
    if (versions === null) {
      toast.error(packName, {
        description: registry.error.value ?? t('manager.errorConnecting')
      })
      return
    }
    const version = versions[0]?.version
    if (!version) {
      toast.warning(packName, { description: t('manager.noUpdateVersion') })
      return
    }
    if (version === getInstalledPackVersion(pack.id)) {
      toast.info(packName, {
        description: t('manager.updateVersionInstalled', { version })
      })
      return
    }
    await installPack.call({
      id: pack.id,
      version,
      selected_version: version,
      repository: pack.repository ?? '',
      channel: 'default',
      mode: 'cache'
    })
  }

  async function updatePacks(
    packs: RegistryPack[],
    policy: keyof typeof versionStatusFilters = 'active'
  ) {
    const packsToUpdate = packs.filter(
      (pack): pack is RegistryPack & { id: NodePackId } =>
        isEnabledPackId(pack.id) &&
        !isInstallingPackId(pack.id) &&
        !getReservedAction(pack.id)
    )
    if (!packsToUpdate.length) return
    for (const pack of packsToUpdate) {
      updatingPacksIds.value.add(pack.id)
    }
    try {
      for (const pack of packsToUpdate) {
        await switchPack(pack, policy)
      }
    } catch (error) {
      reportError(error, {
        surface: 'platform',
        errorType: 'failure_updating_node_packs'
      })
      toast.error(t('manager.update'), {
        description: t('manager.updateFailed')
      })
    } finally {
      for (const pack of packsToUpdate) {
        updatingPacksIds.value.delete(pack.id)
      }
      installPack.clear()
    }
  }

  const uninstallPack = async (
    params: ManagerPackInfo,
    signal?: AbortSignal
  ) => {
    installPack.clear()
    installPack.cancel()

    installingPacksIds.value.add(params.id)
    const uninstallParams: components['schemas']['UninstallPackParams'] = {
      node_name: params.id,
      is_unknown: false
    }
    const task = (taskId: string) => {
      taskIdToPackId.value.set(taskId, params.id)
      return managerService.uninstallPack(uninstallParams, taskId, signal)
    }
    await enqueueTaskWithLogs(
      task,
      t('manager.uninstalling', { id: params.id }),
      params.id
    )
  }

  const updatePack = useCachedRequest<ManagerPackInfo, void>(
    async (params: ManagerPackInfo, signal?: AbortSignal) => {
      updateAllPacks.cancel()
      const updateParams: components['schemas']['UpdatePackParams'] = {
        node_name: params.id,
        node_ver: params.version
      }
      const task = (taskId: string) =>
        managerService.updatePack(updateParams, taskId, signal)
      await enqueueTaskWithLogs(
        task,
        t('g.updating', { id: params.id }),
        params.id
      )
    },
    { maxSize: 1 }
  )

  const updateAllPacks = useCachedRequest<UpdateAllPacksParams, void>(
    async (params: UpdateAllPacksParams, signal?: AbortSignal) => {
      const task = (taskId: string) =>
        managerService.updateAllPacks(params, taskId, signal)
      await enqueueTaskWithLogs(task, t('manager.updatingAllPacks'))
    },
    { maxSize: 1 }
  )

  const disablePack = async (params: ManagerPackInfo, signal?: AbortSignal) => {
    const disableParams: components['schemas']['DisablePackParams'] = {
      node_name: params.id,
      is_unknown: false
    }
    const task = (taskId: string) =>
      managerService.disablePack(disableParams, taskId, signal)
    await enqueueTaskWithLogs(
      task,
      t('g.disabling', { id: params.id }),
      params.id
    )
  }

  const enablePack = async (params: ManagerPackInfo, signal?: AbortSignal) => {
    const enableParams: components['schemas']['EnablePackParams'] = {
      cnr_id: params.id
    }
    const task = (taskId: string) =>
      managerService.enablePack(enableParams, taskId, signal)
    await enqueueTaskWithLogs(
      task,
      t('g.enabling', { id: params.id }),
      params.id
    )
  }

  const getInstalledPackVersion = (packId: NodePackId) => {
    if (!Object.hasOwn(installedPacks.value, packId)) return
    const pack = installedPacks.value[packId]
    return pack.ver
  }

  const clearLogs = () => {
    taskLogs.value = []
  }

  const resetTaskState = () => {
    queueError.value = null
    taskLogs.value = []
    serverTaskHistory.value = {}
    requestFailures.value = {}
    succeededTasksIds.value = []
    failedTasksIds.value = []
    succeededTasksLogs.value = []
    failedTasksLogs.value = []
    installingPacksIds.value.clear()
    updatingPacksIds.value.clear()
    taskIdToPackId.value.clear()
    pendingRequests.value.clear()
    queueStartRequest++
    for (const taskId of logStreams.keys()) stopLogStream(taskId)
    managerQueue.isProcessing.value = false

    taskQueue.value = {
      history: {},
      running_queue: [],
      pending_queue: [],
      installed_packs: {}
    }
  }

  return {
    // Manager state
    isLoading: managerService.isLoading,
    error: managerService.error,
    taskLogs,
    clearLogs,
    resetTaskState,
    setStale,

    // Installed packs state
    installedPacks,
    installedPacksIds,
    isPackInstalled: isInstalledPackId,
    isPackEnabled: isEnabledPackId,
    isPackInstalling: isInstallingPackId,
    getInstalledPackVersion,
    refreshInstalledList,
    supportsReservedActions,
    hasReservedActions,
    refreshReservedActions,
    getReservedAction,
    getReservedActionLabel,
    cancelReservation,

    // Task queue state and actions
    taskHistory,
    taskQueue,
    queueError,
    startQueue,
    isProcessingTasks,
    succeededTasksIds,
    failedTasksIds,
    isTaskFailed,
    isTaskInProgress,
    succeededTasksLogs,
    failedTasksLogs,
    managerQueue,

    // Pack actions
    installPack,
    uninstallPack,
    updatePack,
    updatePacks,
    updateAllPacks,
    disablePack,
    enablePack
  }
})
