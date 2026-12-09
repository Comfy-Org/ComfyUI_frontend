/**
 * V2 Workflow Persistence Composable
 *
 * Key changes from V1:
 * - Uses V2 draft store with per-draft keys
 * - Uses tab state composable for session pointers
 * - Adds 512ms debounce on graph change persistence
 */

import { debounce } from 'es-toolkit'
import { tryOnScopeDispose, until, whenever } from '@vueuse/core'
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import {
  hydratePreservedQuery,
  mergePreservedQueryIntoQuery
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { isCloud } from '@/platform/distribution/types'
import { LOCAL_HANDOFF_PARAM } from '@/platform/openOnCloud/localHandoffProtocol'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useLinkedWorkflowUrlLoader } from '@/platform/workflow/management/composables/useLinkedWorkflowUrlLoader'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import {
  ComfyWorkflow,
  useWorkflowStore
} from '@/platform/workflow/management/stores/workflowStore'
import { PERSIST_DEBOUNCE_MS } from '@/platform/workflow/persistence/base/draftTypes'
import type { StartupOutcome } from '@/platform/workflow/persistence/base/draftTypes'
import {
  clearAllWorkspaceStorage,
  clearUnscopedDraftStorage,
  clearWorkflowRestoreState,
  fenceWorkflowStorageForAuthState,
  isWorkflowStorageTransitioning,
  prepareWorkflowLogoutTransition,
  releaseWorkflowStorageAuthFence,
  registerWorkflowPersistence
} from '@/platform/workflow/persistence/base/storageIO'
import { showDraftSaveFailedToast } from '@/platform/workflow/persistence/draftSaveFailureToast'
import { projectWorkflowDraftKey } from '@/platform/workspace/projects/projectWorkflowRegistry'
import { useWorkflowDraftStoreV2 } from '@/platform/workflow/persistence/stores/workflowDraftStoreV2'
import { createDraftEvictionPolicy } from '@/platform/workflow/persistence/draftEvictionPolicy'
import { useWorkflowTabState } from './useWorkflowTabState'
import { useSharedWorkflowUrlLoader } from '@/platform/workflow/sharing/composables/useSharedWorkflowUrlLoader'
import { useTemplateUrlLoader } from '@/platform/workflow/templates/composables/useTemplateUrlLoader'
import { api } from '@/scripts/api'
import { useNewUserService } from '@/services/useNewUserService'
import { useApp } from '@/scripts/appInstance'

const PERSIST_RETRY_BACKOFF_MS = 5_000

async function clearUnscopedDraftsAfterNewUserCheck(): Promise<void> {
  const newUserService = useNewUserService()
  await until(() => newUserService.isNewUser() !== null).toBe(true)
  clearUnscopedDraftStorage()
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
      route.query
    )

    if (mergedQuery) {
      await router.replace({ query: mergedQuery })
    }

    return mergedQuery ?? route.query
  }

  const workflowPersistenceEnabled = computed(() =>
    settingStore.get('Comfy.Workflow.Persist')
  )

  const lastSavedJsonByPath = ref<Record<string, string>>({})
  const persistenceRetryAfterByPath = new Map<string, number>()
  const reportedPersistenceFailurePaths = new Set<string>()

  watch(workflowPersistenceEnabled, (enabled) => {
    if (!enabled) {
      draftStore.reset()
      lastSavedJsonByPath.value = {}
      persistenceRetryAfterByPath.clear()
      reportedPersistenceFailurePaths.clear()
    }
  })

  function shouldBackOffPersistence(workflowPath: string): boolean {
    const retryAfter = persistenceRetryAfterByPath.get(workflowPath)
    return retryAfter !== undefined && Date.now() < retryAfter
  }

  function recordPersistenceFailure(workflowPath: string): void {
    persistenceRetryAfterByPath.set(
      workflowPath,
      Date.now() + PERSIST_RETRY_BACKOFF_MS
    )
    if (reportedPersistenceFailurePaths.has(workflowPath)) return

    reportedPersistenceFailurePaths.add(workflowPath)
    showDraftSaveFailedToast()
  }

  function clearPersistenceFailure(workflowPath: string): void {
    persistenceRetryAfterByPath.delete(workflowPath)
    reportedPersistenceFailurePaths.delete(workflowPath)
  }

  const persistCurrentWorkflow = () => {
    if (!workflowPersistenceEnabled.value) return
    if (isWorkflowStorageTransitioning()) return
    const activeWorkflow = workflowStore.activeWorkflow
    if (!activeWorkflow) return

    const workflowPath = activeWorkflow.path
    if (shouldBackOffPersistence(workflowPath)) return

    const graph = activeWorkflow.changeTracker.hasPreview
      ? activeWorkflow.activeState
      : useApp().rootGraph.serialize()
    const workflowJson = JSON.stringify(graph)

    if (workflowJson === lastSavedJsonByPath.value[workflowPath]) return

    const draftKey = projectWorkflowDraftKey(activeWorkflow)
    const saved = draftStore.saveDraft(
      draftKey,
      workflowJson,
      { name: activeWorkflow.key, isTemporary: activeWorkflow.isTemporary },
      {
        minUpdatedAt: activeWorkflow.lastModified,
        evictionPolicy: createDraftEvictionPolicy(workflowStore)
      }
    )

    if (!saved) {
      recordPersistenceFailure(workflowPath)
      return
    }

    clearPersistenceFailure(workflowPath)
    tabState.setActivePath(workflowPath)

    lastSavedJsonByPath.value[workflowPath] = workflowJson

    if (!activeWorkflow.isTemporary && !activeWorkflow.isModified) {
      draftStore.removeDraft(draftKey)
    }
  }

  // Debounced version for graphChanged events
  const debouncedPersist = debounce(persistCurrentWorkflow, PERSIST_DEBOUNCE_MS)

  function flushPendingPersistence() {
    debouncedPersist.flush()
  }

  const unregisterPersistence = registerWorkflowPersistence({
    flush: flushPendingPersistence,
    cancel: debouncedPersist.cancel,
    resumeAfterAbort: persistCurrentWorkflow
  })
  window.addEventListener('pagehide', flushPendingPersistence)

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
      { once: true }
    )
  }

  async function waitForRestoreIdentity(): Promise<() => boolean> {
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

  onUserLogout(() => {
    if (!isCloud) return
    authTransitionVersion++
    resolvedAuthSubject = null
    draftStore.setAuthSubject(null)
    stopPendingWorkspaceReadinessWatcher()
    fenceWorkflowStorageForAuthState()
    clearAllWorkspaceStorage()
  })
  onUserResolved((user) => {
    if (!isCloud) return
    void clearUnscopedDraftsAfterNewUserCheck()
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
          await draftStore.loadPersistedWorkflow({
            fallbackToLatestDraft: true
          })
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

  const loadPreviousWorkflowFromStorage = async (isCurrent: () => boolean) => {
    const sessionPath = tabState.getActivePath()

    if (
      sessionPath &&
      (await draftStore.loadPersistedWorkflow({
        preferredPath: sessionPath,
        isCurrent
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
      isCurrent
    })
  }

  /**
   * The blank canvas startup opens for itself is not the user's work, but the
   * active-workflow watcher has already saved it. Drop the draft and the
   * pointer to it, or the next boot restores it and reports `restored`.
   */
  const discardStartupBlankDraft = () => {
    const blank = workflowStore.activeWorkflow
    if (!blank?.isTemporary || blank.isModified) return

    debouncedPersist.cancel()
    draftStore.removeDraft(blank.path)
    delete lastSavedJsonByPath.value[blank.path]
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
    workflowLinkPending = false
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
    const linkedWorkflow =
      await linkedWorkflowUrlLoader.openLinkedWorkflowFromUrl()
    const workflowLinkPending = linkedWorkflow === 'pending'
    openedLinkedWorkflow = linkedWorkflow === 'opened'
    if (openedLinkedWorkflow) return 'restored'

    if (!workflowPersistenceEnabled.value) {
      return await resolveStartupOutcome(workflowLinkPending)
    }

    const isRestoreCurrent = await waitForRestoreIdentity()

    try {
      if (getRestorableTabState()) {
        return 'restored'
      }

      await workflowStore.loadWorkflows()
      if (!isRestoreCurrent()) return 'restored'
      const restored = await loadPreviousWorkflowFromStorage(isRestoreCurrent)
      if (!isRestoreCurrent()) return 'restored'
      return restored
        ? 'restored'
        : await resolveStartupOutcome(workflowLinkPending)
    } catch (err) {
      console.error('Error loading previous workflow', err)
      return await resolveStartupOutcome(workflowLinkPending)
    }
  }

  const loadTemplateFromUrlIfPresent = async () => {
    const query = await ensureTemplateQueryFromIntent()
    const hasTemplateUrl = query.template && typeof query.template === 'string'

    return hasTemplateUrl
      ? await templateUrlLoader.loadTemplateFromUrl()
      : undefined
  }

  const loadSharedWorkflowFromUrlIfPresent = async () => {
    return await sharedWorkflowUrlLoader.loadSharedWorkflowFromUrl()
  }

  // Setup watchers
  watch(
    () => workflowStore.activeWorkflow?.key,
    (activeWorkflowKey) => {
      if (!activeWorkflowKey) return
      // Flush any pending persistence from the previous workflow
      debouncedPersist.flush()
      // Persist the new workflow immediately
      persistCurrentWorkflow()
    }
  )

  // Debounced persistence on graph changes
  api.addEventListener('graphChanged', debouncedPersist)

  // Clean up event listener when component unmounts
  tryOnScopeDispose(() => {
    api.removeEventListener('graphChanged', debouncedPersist)
    window.removeEventListener('pagehide', flushPendingPersistence)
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
            typeof path === 'string' && path.startsWith(ComfyWorkflow.basePath)
        )
      const activeIndex = paths.indexOf(active.path)

      return { paths, activeIndex }
    }
  )

  function getActiveWorkflow(): ComfyWorkflow | null {
    return activeWorkflow.value
  }

  // Track whether tab state has been properly restored to avoid
  // overwriting with stale data during initialization
  let tabStateRestored = false

  watch(restoreState, ({ paths, activeIndex }) => {
    // Only persist after tab state has been restored to avoid
    // writing leaked data from wrong workspace during init
    if (workflowPersistenceEnabled.value && tabStateRestored) {
      tabState.setOpenPaths(paths, activeIndex)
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

  const stampWithDraftTime = (
    restored: ComfyWorkflow,
    draftPath: string,
    draftUpdatedAt: number
  ) => {
    if (restored.path === draftPath) restored.lastModified = draftUpdatedAt
  }

  const restoreSavedTabs = async () => {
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

    storedWorkflows.forEach((path: string) => {
      if (workflowStore.getWorkflowByPath(path)) return
      const draft = draftStore.getDraft(path)
      if (!draft?.isTemporary) return
      try {
        const workflowData = JSON.parse(draft.data)
        const restored = workflowStore.createTemporary(draft.name, workflowData)
        stampWithDraftTime(restored, path, draft.updatedAt)
      } catch (err) {
        console.warn(
          'Failed to parse workflow draft, creating with default',
          err
        )
        draftStore.removeDraft(path)
        workflowStore.createTemporary(draft.name)
      }
    })

    workflowStore.openWorkflowsInBackground({
      left: storedWorkflows.slice(0, storedActiveIndex),
      right: storedWorkflows.slice(storedActiveIndex)
    })

    tabStateRestored = true
    if (openedLinkedWorkflow) return

    const activePath = storedWorkflows[storedActiveIndex]
    const workflow = activePath
      ? workflowStore.getWorkflowByPath(activePath)
      : null
    if (workflow) {
      await useWorkflowService().openWorkflow(workflow)
    }
  }

  return {
    initializeWorkflow,
    loadSharedWorkflowFromUrlIfPresent,
    loadTemplateFromUrlIfPresent,
    restoreWorkflowTabsState
  }
}
