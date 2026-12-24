/**
 * V2 Workflow Persistence Composable
 *
 * Key changes from V1:
 * - Uses V2 draft store with per-draft keys
 * - Uses tab state composable for session pointers
 * - Adds 512ms debounce on graph change persistence
 */

import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { tryOnScopeDispose, until, whenever } from '@vueuse/core'
import { debounce } from 'es-toolkit'
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { isCloud } from '@/platform/distribution/types'
import {
  hydratePreservedQuery,
  mergePreservedQueryIntoQuery,
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { LOCAL_HANDOFF_PARAM } from '@/platform/openOnCloud/localHandoffProtocol'
import { useSettingStore } from '@/platform/settings/settingStore'
import { canCaptureCanvas } from '@/platform/workflow/core/canvasTrackerOwnership'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { stringifyWorkflowState } from '@/platform/workflow/core/utils/stringifyWorkflowState'
import { useLinkedWorkflowUrlLoader } from '@/platform/workflow/management/composables/useLinkedWorkflowUrlLoader'
import {
  ComfyWorkflow,
  useWorkflowStore,
} from '@/platform/workflow/management/stores/workflowStore'
import {
  draftPayloadStorage,
  hydrateDraftPayloads,
  isDraftPayloadStoreReady,
} from '@/platform/workflow/persistence/base/draftPayloadStore'
import { PERSIST_DEBOUNCE_MS } from '@/platform/workflow/persistence/base/draftTypes'
import type { StartupOutcome } from '@/platform/workflow/persistence/base/draftTypes'
import {
  clearAllWorkspaceStorage,
  clearUnscopedAgentStorage,
  clearUnscopedDraftStorage,
  clearV1DraftStorage,
  clearWorkflowRestoreState,
  fenceWorkflowStorageForAuthState,
  isWorkflowStorageTransitioning,
  prepareWorkflowLogoutTransition,
  releaseWorkflowStorageAuthFence,
  registerWorkflowPersistence,
} from '@/platform/workflow/persistence/base/storageIO'
import {
  withWorkflowViewState,
  workflowViewStateEqual,
} from '@/platform/workflow/persistence/base/workflowViewState'
import { createDraftEvictionPolicy } from '@/platform/workflow/persistence/draftEvictionPolicy'
import { showDraftSaveFailedToast } from '@/platform/workflow/persistence/draftSaveFailureToast'
import { useWorkflowDraftStoreV2 } from '@/platform/workflow/persistence/stores/workflowDraftStoreV2'
import {
  pendingOrphanPaths,
  preservePendingDraftKeys,
  reconcileRememberedDraftKeys,
  restoreTemporaryWorkflowsFromDrafts,
} from '@/platform/workflow/persistence/workflowRecovery'
import { useSharedWorkflowUrlLoader } from '@/platform/workflow/sharing/composables/useSharedWorkflowUrlLoader'
import { useTemplateUrlLoader } from '@/platform/workflow/templates/composables/useTemplateUrlLoader'
import type { TemplateActivationOptions } from '@/platform/workflow/templates/composables/useTemplateWorkflows'
import {
  applyRecoveryMarks,
  isProjectSwitching,
  isUnrecoveredDraftPath,
} from '@/platform/workspace/projects/projectSwitchState'
import { projectWorkflowDraftKey } from '@/platform/workspace/projects/projectWorkflowRegistry'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import { useNewUserService } from '@/services/useNewUserService'

import { useWorkflowTabState } from './useWorkflowTabState'

const PERSIST_RETRY_BACKOFF_MS = 5_000

async function clearAfterNewUserCheck(clear: () => void): Promise<void> {
  const newUserService = useNewUserService()
  await until(() => newUserService.isNewUser() !== null).toBe(true)
  if (!isDraftPayloadStoreReady()) await hydrateDraftPayloads()
  clear()
}

export function useWorkflowPersistenceV2() {
  const workflowStore = useWorkflowStore()
  const settingStore = useSettingStore()
  const route = useRoute()
  const router = useRouter()
  const sharedWorkflowUrlLoader = useSharedWorkflowUrlLoader()
  const templateUrlLoader = useTemplateUrlLoader()
  const linkedWorkflowUrlLoader = useLinkedWorkflowUrlLoader()
  let openedLinkedWorkflow = false
  const TEMPLATE_NAMESPACE = PRESERVED_QUERY_NAMESPACES.TEMPLATE
  const SHARE_NAMESPACE = PRESERVED_QUERY_NAMESPACES.SHARE
  const LOCAL_HANDOFF_NAMESPACE = PRESERVED_QUERY_NAMESPACES.LOCAL_HANDOFF
  const { flags } = useFeatureFlags()
  const draftStore = useWorkflowDraftStoreV2()
  draftStore.setAuthSubject(isCloud ? null : undefined)
  const tabState = useWorkflowTabState()
  const { isAuthInitialized, onUserLogout, onUserResolved } = useCurrentUser()
  const teamWorkspaceStore = useTeamWorkspaceStore()
  let stopWorkspaceReadinessWatcher: (() => void) | undefined
  let resolvedAuthSubject: string | null = null
  let authTransitionVersion = 0
  let authTransition = Promise.resolve()

  function stopPendingWorkspaceReadinessWatcher(): void {
    stopWorkspaceReadinessWatcher?.()
    stopWorkspaceReadinessWatcher = undefined
  }

  const ensureTemplateQueryFromIntent = async () => {
    hydratePreservedQuery(TEMPLATE_NAMESPACE)
    const mergedQuery = mergePreservedQueryIntoQuery(
      TEMPLATE_NAMESPACE,
      route.query,
    )

    if (mergedQuery) {
      await router.replace({ query: mergedQuery })
    }

    return mergedQuery ?? route.query
  }

  const workflowPersistenceEnabled = computed(() =>
    settingStore.get('Comfy.Workflow.Persist'),
  )

  const lastSavedJsonByPath = ref<
    Partial<
      Record<
        string,
        {
          instanceId: string
          lastModified: number
          isModified: boolean
          json: string
        }
      >
    >
  >({})
  const persistenceRetryAfterByPath = new Map<string, number>()
  let reclaiming = false
  let disposed = false
  let persistenceScope = draftStore.getScope()

  function clearPersistenceTracking(): void {
    lastSavedJsonByPath.value = {}
    persistenceRetryAfterByPath.clear()
  }

  watch(workflowPersistenceEnabled, (enabled) => {
    if (!enabled) {
      draftStore.reset()
      clearPersistenceTracking()
    }
  })

  const getCurrentWorkflowDraft = (
    activeWorkflow: ComfyWorkflow,
  ): {
    state: ComfyWorkflowJSON
    json: string
  } | null => {
    const comfyApp = useApp()
    const hasPreview = activeWorkflow.changeTracker?.hasPreview
    const graphData = hasPreview
      ? activeWorkflow.activeState
      : (comfyApp.rootGraph.serialize() as unknown as ComfyWorkflowJSON)
    if (!graphData) return null
    const graph = activeWorkflow.graph
    const view = hasPreview
      ? activeWorkflow.changeTracker?.ds
      : graph && comfyApp.hasPendingCamera(graph)
        ? undefined
        : comfyApp.canvas.ds
    const state = withWorkflowViewState(graphData, view, {
      enabled: settingStore.get('Comfy.EnableWorkflowViewRestore'),
    })
    const json = stringifyWorkflowState(state, 'persist_current_workflow')
    return json === undefined ? null : { state, json }
  }

  const saveWorkflowDraft = (
    activeWorkflow: ComfyWorkflow,
    workflowJson: string,
    options: { evict: boolean },
  ): boolean => {
    try {
      return draftStore.saveDraft(
        projectWorkflowDraftKey(activeWorkflow),
        workflowJson,
        {
          name: activeWorkflow.key,
          isTemporary: activeWorkflow.isTemporary,
          isModified: activeWorkflow.isModified,
        },
        {
          ...options,
          minUpdatedAt: activeWorkflow.lastModified,
          ...(options.evict && {
            evictionPolicy: createDraftEvictionPolicy(workflowStore),
          }),
        },
      )
    } catch (error) {
      console.error('Failed to persist workflow draft', error)
      return false
    }
  }

  const notifyDraftSaveFailure = () => {
    if (!draftStore.shouldNotifySaveFailure()) return
    showDraftSaveFailedToast()
  }

  const shouldRemoveSavedDraft = (
    activeWorkflow: ComfyWorkflow,
    draftState: ComfyWorkflowJSON,
  ): boolean =>
    !activeWorkflow.isTemporary &&
    !activeWorkflow.isModified &&
    workflowViewStateEqual(
      activeWorkflow.initialState?.extra?.ds,
      draftState.extra?.ds,
    )

  function canPersist() {
    return (
      !draftStore.isPersistencePaused() &&
      workflowPersistenceEnabled.value &&
      !isWorkflowStorageTransitioning() &&
      !isProjectSwitching()
    )
  }

  function captureTarget() {
    if (!canPersist()) return
    const activeWorkflow = workflowStore.activeWorkflow
    const tracker = activeWorkflow?.changeTracker
    if (!activeWorkflow || !tracker || !canCaptureCanvas(tracker)) return

    if (activeWorkflow.graph && activeWorkflow.graph !== useApp().rootGraph)
      return

    return activeWorkflow
  }

  function reclaimAndRetry(
    activeWorkflow: ComfyWorkflow,
    scope: string,
    draftKey: string,
    cacheKey: string,
  ) {
    const workflowPath = activeWorkflow.path
    const transitionVersion = authTransitionVersion
    const isCurrent = () =>
      !disposed &&
      authTransitionVersion === transitionVersion &&
      workflowStore.activeWorkflow === activeWorkflow &&
      workflowStore.getWorkflowByPath(workflowPath) === activeWorkflow &&
      activeWorkflow.path === workflowPath &&
      draftStore.getScope() === scope &&
      projectWorkflowDraftKey(activeWorkflow) === draftKey
    reclaiming = true
    void draftStore
      .reclaimDraftSpace({
        path: draftKey,
        policy: createDraftEvictionPolicy(workflowStore),
        isCurrent,
      })
      .then((reclaimed) => {
        if (!reclaimed || !isCurrent()) return
        persistenceRetryAfterByPath.delete(cacheKey)
        persistCurrentWorkflow()
      })
      .finally(() => {
        reclaiming = false
      })
  }

  // Checkpoint flushes bypass this comparison and verify storage again.
  function alreadyPersisted(
    cacheKey: string,
    saveKey: NonNullable<(typeof lastSavedJsonByPath.value)[string]>,
  ) {
    const previous = lastSavedJsonByPath.value[cacheKey]
    return (
      previous?.instanceId === saveKey.instanceId &&
      previous.lastModified === saveKey.lastModified &&
      previous.isModified === saveKey.isModified &&
      previous.json === saveKey.json
    )
  }

  const persistCurrentWorkflow = ({ evict = true, force = false } = {}) => {
    const activeWorkflow = captureTarget()
    if (!activeWorkflow) return
    const scope = draftStore.getScope()
    if (scope !== persistenceScope) {
      clearPersistenceTracking()
      persistenceScope = scope
    }
    const workflowPath = activeWorkflow.path
    const draftKey = projectWorkflowDraftKey(activeWorkflow)
    if (isUnrecoveredDraftPath(scope, draftKey)) return
    const cacheKey = `${scope}:${draftKey}`
    const retryAfter = persistenceRetryAfterByPath.get(cacheKey)
    if (!force && retryAfter !== undefined && Date.now() < retryAfter) return

    const draft = getCurrentWorkflowDraft(activeWorkflow)
    if (!draft) return
    const { state: draftState, json: workflowJson } = draft
    const saveKey = {
      instanceId: activeWorkflow.instanceId,
      lastModified: activeWorkflow.lastModified,
      isModified: activeWorkflow.isModified,
      json: workflowJson,
    }
    if (!force && alreadyPersisted(cacheKey, saveKey)) return

    if (!saveWorkflowDraft(activeWorkflow, workflowJson, { evict })) {
      persistenceRetryAfterByPath.set(
        cacheKey,
        Date.now() + PERSIST_RETRY_BACKOFF_MS,
      )
      notifyDraftSaveFailure()
      if (!evict || reclaiming || draftPayloadStorage() !== 'indexedDB') return
      reclaimAndRetry(activeWorkflow, scope, draftKey, cacheKey)
      return
    }

    persistenceRetryAfterByPath.delete(cacheKey)
    draftStore.markSaveSucceeded()

    // Update session pointer
    tabState.setActivePath(workflowPath)

    if (shouldRemoveSavedDraft(activeWorkflow, draftState)) {
      if (!draftStore.removeDraft(draftKey)) {
        notifyDraftSaveFailure()
        return
      }
    }
    lastSavedJsonByPath.value[cacheKey] = saveKey
  }

  const debouncedPersist = debounce(
    () => persistCurrentWorkflow(),
    PERSIST_DEBOUNCE_MS,
  )

  function flushPendingPersistence() {
    debouncedPersist.cancel()
    persistCurrentWorkflow({ force: true })
  }

  function persistOnPageHide() {
    debouncedPersist.cancel()
    persistCurrentWorkflow({ evict: false, force: true })
  }

  const unregisterPersistence = registerWorkflowPersistence({
    flush: flushPendingPersistence,
    cancel: debouncedPersist.cancel,
    resumeAfterAbort: () => persistCurrentWorkflow({ force: true }),
  })
  window.addEventListener('pagehide', persistOnPageHide)

  const isWorkspaceInitConcluded = () =>
    (teamWorkspaceStore.initState === 'ready' &&
      teamWorkspaceStore.activeWorkspaceId !== null) ||
    teamWorkspaceStore.initState === 'error'

  function resumePersistenceWhenWorkspaceIsReady(): void {
    stopPendingWorkspaceReadinessWatcher()
    if (isWorkspaceInitConcluded()) {
      releaseWorkflowStorageAuthFence()
      return
    }

    stopWorkspaceReadinessWatcher = whenever(
      isWorkspaceInitConcluded,
      () => {
        stopWorkspaceReadinessWatcher = undefined
        releaseWorkflowStorageAuthFence()
      },
      { once: true },
    )
  }

  void hydrateDraftPayloads()

  async function waitForRestoreIdentity(): Promise<() => boolean> {
    if (!isDraftPayloadStoreReady()) await hydrateDraftPayloads()
    if (isCloud && !isAuthInitialized.value)
      await until(isAuthInitialized).toBe(true)
    const restoreVersion = authTransitionVersion
    if (isCloud) await authTransition
    return () => restoreVersion === authTransitionVersion
  }

  async function waitForWorkspaceInitialization(): Promise<void> {
    if (isWorkspaceInitConcluded()) return
    await until(isWorkspaceInitConcluded).toBe(true)
  }

  if (!isCloud) void clearAfterNewUserCheck(clearV1DraftStorage)

  onUserLogout(() => {
    if (!isCloud) return
    authTransitionVersion++
    resolvedAuthSubject = null
    fenceWorkflowStorageForAuthState()
    draftStore.reset()
    draftStore.setAuthSubject(null)
    clearPersistenceTracking()
    stopPendingWorkspaceReadinessWatcher()
    debouncedPersist.cancel()
    void clearAllWorkspaceStorage()
  })
  onUserResolved((user) => {
    if (!isCloud) return
    void clearAfterNewUserCheck(clearUnscopedDraftStorage)
    clearUnscopedAgentStorage()
    stopPendingWorkspaceReadinessWatcher()
    const previousSubject = resolvedAuthSubject
    resolvedAuthSubject = user.id

    if (!previousSubject || previousSubject === user.id) {
      draftStore.setAuthSubject(user.id)
      resumePersistenceWhenWorkspaceIsReady()
      return
    }

    const transitionVersion = ++authTransitionVersion

    const accountSwitchFence = prepareWorkflowLogoutTransition()
    debouncedPersist.cancel()
    draftStore.reset()
    clearPersistenceTracking()
    clearWorkflowRestoreState()
    authTransition = authTransition
      .then(async () => {
        try {
          if (transitionVersion !== authTransitionVersion) return
          workflowStore.activeWorkflow = null
          await useWorkflowService().loadBlankWorkflow()
          if (transitionVersion !== authTransitionVersion) return
          draftStore.setAuthSubject(user.id)
          await waitForWorkspaceInitialization()
          if (transitionVersion !== authTransitionVersion) return
          accountSwitchFence.release()
          releaseWorkflowStorageAuthFence()
          await runWithPersistencePaused(() =>
            draftStore.loadPersistedWorkflow({
              fallbackToLatestDraft: true,
              isCurrent: () => transitionVersion === authTransitionVersion,
            }),
          )
        } catch (error) {
          if (transitionVersion === authTransitionVersion) {
            draftStore.setAuthSubject(user.id)
            resumePersistenceWhenWorkspaceIsReady()
          }
          throw error
        } finally {
          accountSwitchFence.release()
        }
      })
      .catch((error: unknown) => {
        console.error('Error switching workflow persistence identity', error)
      })
  })

  const runWithPersistencePaused = async <T>(
    operation: () => Promise<T>,
  ): Promise<T> => {
    const resumePersistence = draftStore.pausePersistence()
    try {
      return await operation()
    } finally {
      // Graph loads emit graphChanged. Discard any startup-only trailing save
      // before allowing user-driven persistence again.
      debouncedPersist.cancel()
      resumePersistence()
    }
  }

  const loadPreviousWorkflowFromStorage = async (isCurrent: () => boolean) => {
    const sessionPath = tabState.getActivePath()

    if (
      sessionPath &&
      (await draftStore.loadPersistedWorkflow({
        preferredPath: sessionPath,
        isCurrent,
      }))
    )
      return true

    if (!isCurrent()) return false
    if (sessionPath) {
      const saved = workflowStore.getWorkflowByPath(sessionPath)
      if (
        saved &&
        (await useWorkflowService().openWorkflow(saved, { isCurrent }))
      )
        return true
    }

    return await draftStore.loadPersistedWorkflow({
      fallbackToLatestDraft: true,
      isCurrent,
    })
  }

  /**
   * The blank canvas startup opens for itself is not the user's work.
   * Discard stale drafts and pointers from older startup persistence.
   */
  const discardStartupBlankDraft = () => {
    const blank = workflowStore.activeWorkflow
    if (!blank?.isTemporary || blank.isModified) return

    debouncedPersist.cancel()
    const draftKey = projectWorkflowDraftKey(blank)
    const scope = draftStore.getScope()
    if (!isUnrecoveredDraftPath(scope, draftKey)) {
      draftStore.removeDraft(draftKey)
    }
    delete lastSavedJsonByPath.value[`${scope}:${draftKey}`]
    tabState.clearActivePathPointer()
  }

  const hasPreservedIntent = (namespace: string, key: string) => {
    if (typeof route.query[key] === 'string') return true
    hydratePreservedQuery(namespace)
    const merged = mergePreservedQueryIntoQuery(namespace, route.query)
    return typeof merged?.[key] === 'string'
  }

  const hasSharedWorkflowIntent = () =>
    hasPreservedIntent(SHARE_NAMESPACE, 'share')

  const hasTemplateUrlIntent = () =>
    hasPreservedIntent(TEMPLATE_NAMESPACE, 'template')

  const hasLocalHandoffIntent = () =>
    flags.openOnCloudEnabled &&
    hasPreservedIntent(LOCAL_HANDOFF_NAMESPACE, LOCAL_HANDOFF_PARAM)

  const resolveStartupOutcome = async (
    workflowLinkPending = false,
  ): Promise<StartupOutcome> => {
    if (settingStore.get('Comfy.TutorialCompleted')) {
      await useApp().loadGraphData()
      return 'restored'
    }

    await useWorkflowService().loadBlankWorkflow()
    await nextTick()
    discardStartupBlankDraft()
    return workflowLinkPending ||
      hasSharedWorkflowIntent() ||
      hasTemplateUrlIntent() ||
      hasLocalHandoffIntent()
      ? 'url-intent'
      : 'fresh'
  }

  const getRestorableTabState = () => {
    const storedTabState = tabState.getOpenPaths()
    const paths = storedTabState?.paths ?? []
    const activeIndex = storedTabState?.activeIndex ?? -1

    if (paths.length === 0 || activeIndex < 0 || activeIndex >= paths.length) {
      return null
    }

    return { paths, activeIndex }
  }

  const initializeWorkflow = async (): Promise<StartupOutcome> => {
    const outcome = await runWithPersistencePaused(async () => {
      const linkedWorkflow =
        await linkedWorkflowUrlLoader.openLinkedWorkflowFromUrl()
      const workflowLinkPending = linkedWorkflow === 'pending'
      openedLinkedWorkflow = linkedWorkflow === 'opened'
      if (openedLinkedWorkflow) return 'restored' as const

      if (!workflowPersistenceEnabled.value) {
        return await resolveStartupOutcome(workflowLinkPending)
      }

      const isRestoreCurrent = await waitForRestoreIdentity()
      try {
        if (getRestorableTabState()) return 'restored' as const
        await workflowStore.loadWorkflows()
        if (!isRestoreCurrent()) return 'restored' as const
        const restored = await loadPreviousWorkflowFromStorage(isRestoreCurrent)
        if (!isRestoreCurrent()) return 'restored' as const
        return restored
          ? ('restored' as const)
          : await resolveStartupOutcome(workflowLinkPending)
      } catch (err) {
        console.error('Error loading previous workflow', err)
        return await resolveStartupOutcome(workflowLinkPending)
      }
    })

    const startupWorkflow = workflowStore.activeWorkflow
    if (
      workflowPersistenceEnabled.value &&
      startupWorkflow?.isTemporary &&
      startupWorkflow.isModified &&
      !draftStore.getDraft(projectWorkflowDraftKey(startupWorkflow))
    ) {
      persistCurrentWorkflow()
    }
    return outcome
  }

  const loadTemplateFromUrlIfPresent = async (
    deferCleanup = false,
    activation?: TemplateActivationOptions,
  ) => {
    const query = await ensureTemplateQueryFromIntent()
    const hasTemplateUrl = query.template && typeof query.template === 'string'

    return hasTemplateUrl
      ? await templateUrlLoader.loadTemplateFromUrl(deferCleanup, activation)
      : undefined
  }

  const loadSharedWorkflowFromUrlIfPresent = async () => {
    return await sharedWorkflowUrlLoader.loadSharedWorkflowFromUrl()
  }

  // Setup watchers
  watch(
    [
      () => workflowStore.activeWorkflow,
      () => workflowStore.activeWorkflow?.path,
    ],
    ([activeWorkflow]) => {
      // beforeLoadNewGraph owns the outgoing synchronous draft save. A pending
      // graphChanged callback belongs to the old graph, so cancel it rather
      // than resolving it against the newly active workflow.
      debouncedPersist.cancel()
      if (
        !activeWorkflow ||
        draftStore.isPersistencePaused() ||
        isWorkflowStorageTransitioning() ||
        isProjectSwitching() ||
        !workflowPersistenceEnabled.value
      )
        return

      // Updating the active pointer is cheap and does not require serializing
      // the newly opened graph. A new temporary workflow gets its first draft
      // through the normal debounce, keeping workflow switching non-blocking.
      tabState.setActivePath(activeWorkflow.path)
      if (activeWorkflow.isTemporary) {
        debouncedPersist()
      }
    },
  )

  // Debounced persistence on graph changes
  api.addEventListener('graphChanged', debouncedPersist)

  // Clean up event listener when component unmounts
  tryOnScopeDispose(() => {
    disposed = true
    api.removeEventListener('graphChanged', debouncedPersist)
    window.removeEventListener('pagehide', persistOnPageHide)
    unregisterPersistence()
    debouncedPersist.cancel()
    stopPendingWorkspaceReadinessWatcher()
  })

  // Restore workflow tabs states
  const openWorkflows = computed(() => workflowStore.openWorkflows)
  const activeWorkflow = computed(() => workflowStore.activeWorkflow)
  const restoreState = computed<{ paths: string[]; activeIndex: number }>(
    () => {
      const active = getActiveWorkflow()
      if (!active) return { paths: [], activeIndex: -1 }
      const paths = openWorkflows.value
        .map((workflow) => workflow.path)
        .filter(
          (path): path is string =>
            typeof path === 'string' && path.startsWith(ComfyWorkflow.basePath),
        )
      const activeIndex = paths.indexOf(active.path)

      return { paths, activeIndex }
    },
  )

  function getActiveWorkflow(): ComfyWorkflow | null {
    return activeWorkflow.value
  }

  // Track whether tab state has been properly restored to avoid
  // overwriting with stale data during initialization
  let tabStateRestored = false

  watch(restoreState, ({ paths, activeIndex }) => {
    if (
      workflowPersistenceEnabled.value &&
      tabStateRestored &&
      !isWorkflowStorageTransitioning() &&
      !isProjectSwitching()
    ) {
      const preservedDraftKeys = preservePendingDraftKeys(
        paths,
        tabState.getOpenPathDraftKeys(),
      )
      tabState.setOpenPaths(paths, activeIndex, preservedDraftKeys)
    }
  })

  /**
   * Restores saved workflow tabs after initializeWorkflow skips the single-workflow fallback.
   * GraphCanvas must call this during startup when workflow persistence is enabled.
   */
  const restoreWorkflowTabsState = async () => {
    try {
      await restoreSavedTabs()
    } finally {
      workflowStore.markTabsRestored()
    }
  }

  function reconcileStartupDraftKeys(
    paths: string[],
    activePath: string | undefined,
    storedDraftKeys: Record<string, string> | undefined,
    restoredPaths: ReadonlyMap<string, string>,
    failedPaths: ReadonlySet<string>,
  ): void {
    if (!storedDraftKeys && failedPaths.size === 0) return
    const { failedDraftKeys, recoveredDraftKeys } =
      reconcileRememberedDraftKeys(
        { paths, activePath, draftKeys: storedDraftKeys },
        restoredPaths,
        failedPaths,
      )
    applyRecoveryMarks(
      draftStore.getScope(),
      recoveredDraftKeys,
      failedDraftKeys,
    )
  }

  function persistStartupDraftKeys(
    storedDraftKeys: Record<string, string> | undefined,
  ): void {
    if (!storedDraftKeys) return
    const { paths, activeIndex } = restoreState.value
    tabState.setOpenPaths(
      paths,
      activeIndex,
      preservePendingDraftKeys(paths, storedDraftKeys),
    )
  }

  function recoverStartupTabs(
    storedWorkflows: string[],
    storedActiveIndex: number,
  ) {
    const storedDraftKeys = tabState.getOpenPathDraftKeys()
    const orphanPaths = pendingOrphanPaths(storedWorkflows, storedDraftKeys)
    const candidatePaths =
      orphanPaths.length > 0
        ? [...storedWorkflows, ...orphanPaths]
        : storedWorkflows
    const { restoredPaths, failedPaths } = restoreTemporaryWorkflowsFromDrafts(
      candidatePaths,
      {
        validateGraph: true,
      },
    )
    reconcileStartupDraftKeys(
      candidatePaths,
      storedWorkflows[storedActiveIndex],
      storedDraftKeys,
      restoredPaths,
      failedPaths,
    )
    const recoveredOrphanPaths = orphanPaths
      .filter((path) => restoredPaths.has(path))
      .map((path) => restoredPaths.get(path) ?? path)

    return { storedDraftKeys, recoveredOrphanPaths }
  }

  async function openRestoredTab(
    activePath: string | undefined,
    isRestoreCurrent: () => boolean,
  ) {
    const workflow = activePath
      ? workflowStore.getWorkflowByPath(activePath)
      : null
    if (workflow) {
      await useWorkflowService().openWorkflow(workflow, {
        isCurrent: isRestoreCurrent,
      })
    }
  }

  const restoreSavedTabs = async () =>
    await runWithPersistencePaused(async () => {
      if (!workflowPersistenceEnabled.value) {
        tabStateRestored = true
        return
      }

      const isRestoreCurrent = await waitForRestoreIdentity()

      try {
        await workflowStore.loadWorkflows()
      } catch (err) {
        console.error('Error loading workflows for tab restore', err)
        await resolveStartupOutcome()
        tabStateRestored = true
        return
      }

      const restorableTabState = isRestoreCurrent()
        ? getRestorableTabState()
        : null
      if (!restorableTabState) {
        tabStateRestored = true
        return
      }
      const { paths: storedWorkflows, activeIndex: storedActiveIndex } =
        restorableTabState

      if (!isRestoreCurrent()) return
      const { storedDraftKeys, recoveredOrphanPaths } = recoverStartupTabs(
        storedWorkflows,
        storedActiveIndex,
      )

      if (!isRestoreCurrent()) return
      workflowStore.openWorkflowsInBackground({
        left: storedWorkflows.slice(0, storedActiveIndex),
        right: [
          ...storedWorkflows.slice(storedActiveIndex),
          ...recoveredOrphanPaths,
        ],
      })

      tabStateRestored = true
      if (openedLinkedWorkflow) return

      await openRestoredTab(
        storedWorkflows[storedActiveIndex],
        isRestoreCurrent,
      )
      if (isRestoreCurrent()) persistStartupDraftKeys(storedDraftKeys)
    })

  return {
    initializeWorkflow,
    loadSharedWorkflowFromUrlIfPresent,
    loadTemplateFromUrlIfPresent,
    clearTemplateUrlIntent: templateUrlLoader.clearTemplateUrlIntent,
    restoreWorkflowTabsState,
  }
}
