import { UnauthorizedError } from '@comfyorg/api-client/ComfyApi'
import { parseNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type {
  NodeExecutionId,
  NodeLocatorId,
} from '@comfyorg/graph-model/nodeIdentification'
import {
  createLeafNodeExecutionId,
  createNodeLocatorId,
  parseNodeExecutionId,
  parseNodeLocatorId,
  tryNormalizeNodeExecutionId,
} from '@comfyorg/graph-model/nodeIdentification'
import {
  areWorkflowIdsEquivalent,
  ensureWorkflowId,
  getLegacyWorkflowId,
} from '@comfyorg/graph-model/workflowId'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import type { WorkflowResponse } from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { createEventHook, until } from '@vueuse/core'
import { union } from 'es-toolkit/compat'
import { defineStore } from 'pinia'
import { computed, markRaw, ref, shallowRef, toRaw, watch } from 'vue'
import type { Raw } from 'vue'

import { assert } from '@/base/assert'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { t } from '@/i18n'
import type {
  LGraph,
  LGraphNode,
  Subgraph,
} from '@/lib/litegraph/src/litegraph'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { useSettingStore } from '@/platform/settings/settingStore'
import { getDefaultWorkflow } from '@/platform/workflow/management/services/defaultWorkflowService'
import { syncEntities } from '@/platform/workflow/management/utils/syncUtil'
import { isWorkflowStorageTransitioning } from '@/platform/workflow/persistence/base/storageIO'
import { withWorkflowViewState } from '@/platform/workflow/persistence/base/workflowViewState'
import { showDraftSaveFailedToast } from '@/platform/workflow/persistence/draftSaveFailureToast'
import { useWorkflowDraftStoreV2 } from '@/platform/workflow/persistence/stores/workflowDraftStoreV2'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import {
  clearUnrecoveredDraftPath,
  isProjectSwitching,
  isUnrecoveredDraftPath,
} from '@/platform/workspace/projects/projectSwitchState'
import {
  bumpDeleteRestorableRevision,
  deleteProjectWorkflowMeta,
  getDeleteRestorableRevision,
  getProjectWorkflowMeta,
  parseWorkflowTimestamp,
  projectWorkflowDraftKey,
  projectWorkflowNameFromPath,
  projectWorkflowPath,
  setProjectWorkflowMeta,
} from '@/platform/workspace/projects/projectWorkflowRegistry'
import {
  formatProjectWorkflowError,
  projectWorkflowsApi,
} from '@/platform/workspace/projects/projectWorkflowsApi'
// oxlint-disable-next-line comfy/no-restricted-paths
import { useWorkflowThumbnail } from '@/renderer/core/thumbnail/useWorkflowThumbnail'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import { useDialogService } from '@/services/dialogService'
import { useWidgetHistoryStore } from '@/stores/widgetHistoryStore'
import { generateUUID, getPathDetails } from '@/utils/formatUtil'
import { isAbortError, isSubgraph } from '@/utils/typeGuardUtil'

import {
  ComfyWorkflow,
  registerWorkflowRuntime,
  reportWorkflowStateAnomaly,
} from './comfyWorkflow'
import type {
  ChangeTrackerConstructor,
  LoadedComfyWorkflow,
} from './comfyWorkflow'
import { useWorkflowBookmarkStore } from './workflowBookmarkStore'
import type {
  SyncWorkflowsOutcome,
  WorkflowRenameResult,
  WorkflowSavedAsEvent,
  WorkflowStore,
} from './workflowStoreTypes'
export { ComfyWorkflow, type LoadedComfyWorkflow }

export const useWorkflowStore = defineStore('workflow', () => {
  let changeTrackerClass: ChangeTrackerConstructor | undefined

  function provideChangeTracker(tracker: ChangeTrackerConstructor): void {
    changeTrackerClass = tracker
  }

  function providedChangeTracker(): ChangeTrackerConstructor {
    assert(
      changeTrackerClass,
      'No change tracker provided; call provideChangeTracker before loading workflows',
    )
    return changeTrackerClass
  }

  const activeProjectId = (): string | undefined => {
    const projectsStore = useProjectsStore()
    return projectsStore.available ? currentProjectId() : undefined
  }

  const belongsToActiveProject = (workflow: ComfyWorkflow): boolean => {
    const projectId = activeProjectId()
    const meta = getProjectWorkflowMeta(workflow.instanceId)
    return projectId === undefined
      ? meta === undefined
      : meta?.projectId === projectId
  }

  const detachMissingWorkflow = (workflow: ComfyWorkflow) => {
    if (isActive(workflow)) return
    if (toRaw(workflowLookup.value[workflow.path]) !== toRaw(workflow)) return
    deleteProjectWorkflowMeta(workflow.instanceId)
    detachWorkflow(workflow)
  }

  const detachOnNotFound = <T>(
    request: Promise<T>,
    onNotFound: () => void,
  ): Promise<T> =>
    request.catch((error: unknown) => {
      if (error instanceof WorkspaceApiError && error.status === 404) {
        onNotFound()
      }
      return Promise.reject(error)
    })

  const workflowForgotten = createEventHook<string>()

  function forgetWorkflowState(rootGraphId: string) {
    useWidgetHistoryStore().clearWorkflow(rootGraphId)
    void workflowForgotten.trigger(rootGraphId)
  }

  function draftView(workflow: ComfyWorkflow) {
    const app = useApp()
    const graph = workflow.graph
    return graph && app.rootGraphOrUndefined === graph
      ? app.hasPendingCamera(graph)
        ? undefined
        : app.canvasOrUndefined?.ds
      : workflow.changeTracker?.ds
  }

  registerWorkflowRuntime({
    createChangeTracker: (workflow, initialState) =>
      new (providedChangeTracker())(workflow, initialState),
    graphEqual: (a, b) => providedChangeTracker().graphEqual(a, b),
    getDraftScope: () => useWorkflowDraftStoreV2().getScope(),
    getDraftKey: (workflow) => projectWorkflowDraftKey(workflow),
    getDraft: (path) => useWorkflowDraftStoreV2().getDraft(path),
    saveDraft(workflow, state) {
      if (isWorkflowStorageTransitioning()) return false
      const drafts = useWorkflowDraftStoreV2()
      const draftKey = projectWorkflowDraftKey(workflow)
      if (isUnrecoveredDraftPath(drafts.getScope(), draftKey)) {
        return false
      }
      try {
        const view = draftView(workflow)
        const draftState = withWorkflowViewState(state, view, {
          enabled: useSettingStore().get('Comfy.EnableWorkflowViewRestore'),
        })
        const saved = drafts.saveDraft(
          draftKey,
          JSON.stringify(draftState),
          {
            name: workflow.key,
            isTemporary: workflow.isTemporary,
            isModified: workflow.isModified,
          },
          {
            baseContent: workflow.originalContent,
            minUpdatedAt: workflow.lastModified,
          },
        )
        if (saved) {
          drafts.markSaveSucceeded()
          return true
        }
      } catch (error) {
        reportError(error, {
          surface: 'graph',
          errorType: 'error_persisting_workflow_draft',
        })
      }
      if (drafts.shouldNotifySaveFailure()) {
        showDraftSaveFailedToast(workflow.key)
      }
      return false
    },
    removeDraft(path) {
      const draftStore = useWorkflowDraftStoreV2()
      if (isUnrecoveredDraftPath(draftStore.getScope(), path)) return
      draftStore.removeDraft(path)
    },
    markDraftUsed(path) {
      const draftStore = useWorkflowDraftStoreV2()
      draftStore.markDraftUsed(path)
      if (!isProjectSwitching()) {
        clearUnrecoveredDraftPath(draftStore.getScope(), path)
      }
    },
    isDraftPersistenceEnabled: () =>
      useSettingStore().get('Comfy.Workflow.Persist'),
    forgetNodeHistories: forgetWorkflowState,
    async promptSave(workflow) {
      try {
        return await useDialogService().prompt({
          title: t(workflow.saveNamePrompt.title),
          message: t(workflow.saveNamePrompt.message),
          defaultValue: workflow.filename,
        })
      } catch (error) {
        reportError(error, {
          surface: 'graph',
          errorType: 'error_loading_dialog_service_prompt_save',
        })
        return null
      }
    },
    async loadRemote(workflow, read) {
      const meta = getProjectWorkflowMeta(workflow.instanceId)
      if (!meta) return null
      const restoreRevisionBeforeLoad = getDeleteRestorableRevision(
        workflow.instanceId,
      )
      const [details, versionContent] = await detachOnNotFound(
        Promise.all([
          projectWorkflowsApi.get(meta.id),
          projectWorkflowsApi.getContent(meta.id),
        ]),
        () => {
          if (read.isCurrent()) detachMissingWorkflow(workflow)
        },
      )
      return {
        content: JSON.stringify(versionContent.workflow_json),
        lastModified: parseWorkflowTimestamp(details.updated_at),
        applyMetadata() {
          const current = getProjectWorkflowMeta(workflow.instanceId)
          if (current?.id !== meta.id) return
          const canApplyDeleteRestorable =
            getDeleteRestorableRevision(workflow.instanceId) ===
            restoreRevisionBeforeLoad
          if (canApplyDeleteRestorable) {
            bumpDeleteRestorableRevision(workflow.instanceId)
          }
          setProjectWorkflowMeta(workflow.instanceId, {
            ...current,
            ...(canApplyDeleteRestorable
              ? { delete_restorable: details.delete_restorable }
              : {}),
            latestVersion: Math.max(
              current.latestVersion,
              details.latest_version,
              versionContent.version,
            ),
            loadedVersion: versionContent.version,
            versionId: versionContent.id,
          })
        },
      }
    },
    async saveRemote(workflow, state, content) {
      const meta = getProjectWorkflowMeta(workflow.instanceId)
      if (meta) {
        const savingTracker = workflow.changeTracker
        const saved = await projectWorkflowsApi.saveVersion(meta.id, {
          base_version: meta.loadedVersion ?? meta.latestVersion,
          workflow_json: state,
        })
        const current = getProjectWorkflowMeta(workflow.instanceId)
        if (current) {
          const savedContentStillLoaded =
            workflow.changeTracker === savingTracker
          setProjectWorkflowMeta(workflow.instanceId, {
            ...current,
            latestVersion: Math.max(
              current.latestVersion,
              saved.latest_version,
            ),
            ...(savedContentStillLoaded && {
              loadedVersion: saved.latest_version,
              versionId: saved.id,
            }),
          })
        }
        return {
          lastModified: parseWorkflowTimestamp(saved.created_at),
          size: content.length,
        }
      }
      const projectId = activeProjectId()
      if (!projectId || workflow.isPersisted) return null
      const created = await projectWorkflowsApi.create({
        name: projectWorkflowNameFromPath(workflow.path),
        workflow_json: state,
        default_view:
          workflow.initialMode === 'app' || workflow.suffix === 'app.json'
            ? 'app'
            : 'workflow',
      })
      bumpDeleteRestorableRevision(workflow.instanceId)
      setProjectWorkflowMeta(workflow.instanceId, {
        id: created.id,
        projectId: created.project_id ?? projectId,
        delete_restorable: created.delete_restorable,
        latestVersion: created.latest_version,
        loadedVersion: created.latest_version,
      })
      return {
        lastModified: parseWorkflowTimestamp(created.updated_at),
        size: content.length,
      }
    },
    async renameRemote(workflow, newPath) {
      const meta = getProjectWorkflowMeta(workflow.instanceId)
      if (!meta) return null
      const updated = await detachOnNotFound(
        projectWorkflowsApi.rename(meta.id, {
          name: projectWorkflowNameFromPath(newPath),
        }),
        () => detachMissingWorkflow(workflow),
      )
      const current = getProjectWorkflowMeta(workflow.instanceId) ?? meta
      bumpDeleteRestorableRevision(workflow.instanceId)
      setProjectWorkflowMeta(workflow.instanceId, {
        ...current,
        delete_restorable: updated.delete_restorable,
        latestVersion: Math.max(current.latestVersion, updated.latest_version),
      })
      return {
        lastModified: parseWorkflowTimestamp(updated.updated_at),
      }
    },
    async deleteRemote(workflow) {
      const meta = getProjectWorkflowMeta(workflow.instanceId)
      if (!meta) return false
      await detachOnNotFound(projectWorkflowsApi.remove(meta.id), () => {
        deleteProjectWorkflowMeta(workflow.instanceId)
        detachWorkflow(workflow)
      })
      deleteProjectWorkflowMeta(workflow.instanceId)
      return true
    },
  })

  /**
   * History of tab activations. Most recent at the end.
   * Tracks the order in which tabs were activated to support "go to previous" behavior.
   * Lazily cleaned on access.
   */
  const tabActivationHistory = ref<string[]>([])
  const MAX_HISTORY_SIZE = 32

  /**
   * Detach the workflow from the store. lightweight helper function.
   * @param workflow The workflow to detach.
   * @returns The index of the workflow in the openWorkflowPaths array, or -1 if the workflow was not open.
   */
  const detachWorkflow = (workflow: ComfyWorkflow) => {
    delete workflowLookup.value[workflow.path]
    const index = openWorkflowPaths.value.indexOf(workflow.path)
    if (index !== -1) {
      openWorkflowPaths.value = openWorkflowPaths.value.filter(
        (path) => path !== workflow.path,
      )
    }
    return index
  }

  /**
   * Attach the workflow to the store. lightweight helper function.
   * @param workflow The workflow to attach.
   * @param openIndex The index to open the workflow at.
   */
  const attachWorkflow = (workflow: ComfyWorkflow, openIndex: number = -1) => {
    workflowLookup.value[workflow.path] = workflow

    if (openIndex !== -1) {
      openWorkflowPaths.value.splice(openIndex, 0, workflow.path)
    }
  }

  /**
   * The active workflow currently being edited.
   */
  const activeWorkflow = ref<LoadedComfyWorkflow | null>(null)
  const isActive = (workflow: ComfyWorkflow) =>
    activeWorkflow.value?.path === workflow.path
  /**
   * All workflows.
   */
  const workflowLookup = ref<Record<string, ComfyWorkflow>>({})
  const workflows = computed<ComfyWorkflow[]>(() =>
    Object.values(workflowLookup.value),
  )
  const getWorkflowByPath = (path: string): ComfyWorkflow | null =>
    workflowLookup.value[path] ?? null

  /**
   * The paths of the open workflows. It is setup as a ref to allow user
   * to reorder the workflows opened.
   */
  const openWorkflowPaths = ref<string[]>([])
  const openWorkflowPathSet = computed(() => new Set(openWorkflowPaths.value))
  const openWorkflows = computed(() =>
    openWorkflowPaths.value
      .map(getWorkflowByPath)
      .filter((workflow) => workflow !== null),
  )
  const reorderWorkflows = (from: number, to: number) => {
    const paths = openWorkflows.value.map((workflow) => workflow.path)
    const [movedTab] = paths.splice(from, 1)
    paths.splice(to, 0, movedTab)
    openWorkflowPaths.value = paths
  }
  const isOpen = (workflow: ComfyWorkflow) =>
    openWorkflowPathSet.value.has(workflow.path)

  /**
   * Add paths to the list of open workflow paths without loading the files
   * or changing the active workflow.
   *
   * @param paths - The workflows to open, specified as:
   *   - `left`: Workflows to be added to the left.
   *   - `right`: Workflows to be added to the right.
   *
   * Invalid paths (non-strings or paths not found in `workflowLookup.value`)
   * will be ignored. Duplicate paths are automatically removed.
   */
  const openWorkflowsInBackground = (paths: {
    left?: string[]
    right?: string[]
  }) => {
    const { left = [], right = [] } = paths
    if (!left.length && !right.length) return

    const isValidPath = (
      path: unknown,
    ): path is keyof typeof workflowLookup.value =>
      typeof path === 'string' && path in workflowLookup.value

    openWorkflowPaths.value = union(
      left,
      openWorkflowPaths.value,
      right,
    ).filter(isValidPath)
  }

  /**
   * Set the workflow as the active workflow.
   * @param workflow The workflow to open.
   */
  const openWorkflow = async (
    workflow: ComfyWorkflow,
  ): Promise<LoadedComfyWorkflow> => {
    if (isActive(workflow)) {
      const isActiveInstance = toRaw(activeWorkflow.value) === toRaw(workflow)
      if (isActiveInstance && workflow.isLoaded)
        return workflow as LoadedComfyWorkflow
      if (!workflow.isLoaded)
        reportWorkflowStateAnomaly(
          'openWorkflow called on an active workflow that is not loaded',
          'workflowStore.openWorkflow',
          workflow,
          { isActive: true },
        )
    }

    const addedTab = !openWorkflowPaths.value.includes(workflow.path)
    if (addedTab) openWorkflowPaths.value.push(workflow.path)
    const graphState = useApp().rootGraphOrUndefined?.state
    const loadedWorkflow = await workflow.load().catch((error: unknown) => {
      if (addedTab) {
        openWorkflowPaths.value = openWorkflowPaths.value.filter(
          (path) => path !== workflow.path,
        )
      }
      throw error
    })
    if (graphState !== useApp().rootGraphOrUndefined?.state) {
      throw new DOMException('Workflow load was replaced', 'AbortError')
    }
    activeWorkflow.value = loadedWorkflow
    if (!isProjectSwitching() && !loadedWorkflow.isTemporary) {
      const scope = useWorkflowDraftStoreV2().getScope()
      clearUnrecoveredDraftPath(scope, projectWorkflowDraftKey(loadedWorkflow))
    }
    useApp().canvas.bg_tint = loadedWorkflow.tintCanvasBg

    const historyIndex = tabActivationHistory.value.indexOf(workflow.path)
    if (historyIndex !== -1) {
      tabActivationHistory.value.splice(historyIndex, 1)
    }
    tabActivationHistory.value.push(workflow.path)
    if (tabActivationHistory.value.length > MAX_HISTORY_SIZE) {
      tabActivationHistory.value.shift()
    }

    return loadedWorkflow
  }

  const getUnconflictedPath = (
    basePath: string,
    options: { allowProtectedPath?: string } = {},
  ): string => {
    const { directory, filename, suffix } = getPathDetails(basePath)
    const draftStore = useWorkflowDraftStoreV2()
    const scope = draftStore.getScope()
    let counter = 2
    let newPath = basePath
    let skippedProtected = false
    for (;;) {
      const isProtected =
        newPath !== options.allowProtectedPath &&
        isUnrecoveredDraftPath(scope, newPath)
      if (isProtected) skippedProtected = true
      const isTaken =
        Object.hasOwn(workflowLookup.value, newPath) ||
        isProtected ||
        (skippedProtected && draftStore.hasDraft(newPath))
      if (!isTaken) return newPath
      newPath = `${directory}/${filename} (${counter}).${suffix}`
      counter++
    }
  }
  const saveAs = (
    existingWorkflow: ComfyWorkflow,
    path: string,
  ): ComfyWorkflow => {
    existingWorkflow.changeTracker?.prepareForSave()
    const id = generateUUID()
    const state = JSON.parse(
      JSON.stringify(existingWorkflow.activeState),
    ) as ComfyWorkflowJSON
    state.id = id

    const workflow: ComfyWorkflow =
      new (existingWorkflow.constructor as typeof ComfyWorkflow)({
        path,
        modified: Date.now(),
        size: -1,
      })
    workflow.initialMode = existingWorkflow.initialMode
    workflow.searchId = existingWorkflow.searchId
    workflow.searchSessionId = existingWorkflow.searchSessionId
    workflow.templateName = existingWorkflow.templateName
    workflow.originalContent = workflow.content = JSON.stringify(state)
    workflowLookup.value[workflow.path] = workflow
    return workflow
  }

  /**
   * Helper to create a new temporary workflow
   */
  const createNewWorkflow = (
    path: string,
    workflowData?: ComfyWorkflowJSON,
  ): ComfyWorkflow => {
    const workflow = new ComfyWorkflow({
      path,
      modified: Date.now(),
      size: -1,
    })
    workflow.legacyId = getLegacyWorkflowId(workflowData?.id)

    const initialWorkflowData = ensureWorkflowId(
      workflowData ?? getDefaultWorkflow(),
    )
    workflow.originalContent = workflow.content =
      JSON.stringify(initialWorkflowData)

    workflowLookup.value[workflow.path] = workflow
    return workflow
  }

  /**
   * Create a temporary workflow, attempting to reuse an existing workflow if conditions match
   */
  const createTemporary = (
    path?: string,
    workflowData?: ComfyWorkflowJSON,
    options?: { allowProtectedPath?: string },
  ) => {
    const fullPath = getUnconflictedPath(
      ComfyWorkflow.basePath + (path ?? 'Unsaved Workflow.json'),
      options,
    )

    // Try to reuse an existing loaded workflow with the same filename
    // that is not stored in the workflows directory
    if (path && workflowData) {
      const existingWorkflow = workflows.value.find(
        (w) => w.fullFilename === path,
      )
      if (
        existingWorkflow?.changeTracker &&
        !existingWorkflow.directory.startsWith(
          ComfyWorkflow.basePath.slice(0, -1),
        ) &&
        areWorkflowIdsEquivalent(
          existingWorkflow.activeState?.id,
          workflowData.id,
          existingWorkflow.legacyId,
        )
      ) {
        existingWorkflow.legacyId ??= getLegacyWorkflowId(workflowData.id)
        existingWorkflow.changeTracker.reset(
          ensureWorkflowId(workflowData, existingWorkflow.activeState?.id),
        )
        return existingWorkflow
      }
    }

    return createNewWorkflow(fullPath, workflowData)
  }

  /**
   * Create a new temporary workflow without attempting to reuse existing workflows
   */
  const createNewTemporary = (
    path?: string,
    workflowData?: ComfyWorkflowJSON,
  ): ComfyWorkflow => {
    const fullPath = getUnconflictedPath(
      ComfyWorkflow.basePath + (path ?? 'Unsaved Workflow.json'),
    )
    return createNewWorkflow(fullPath, workflowData)
  }

  function forgetNodeHistories(workflow: ComfyWorkflow) {
    const rootGraphId = workflow.activeState?.id
    if (rootGraphId) forgetWorkflowState(rootGraphId)
  }

  const closeWorkflow = async (
    workflow: ComfyWorkflow,
    options: { keepDraft?: boolean } = {},
  ) => {
    openWorkflowPaths.value = openWorkflowPaths.value.filter(
      (path) => path !== workflow.path,
    )
    if (!options.keepDraft) {
      const draftStore = useWorkflowDraftStoreV2()
      const draftKey = projectWorkflowDraftKey(workflow)
      if (!isUnrecoveredDraftPath(draftStore.getScope(), draftKey)) {
        draftStore.removeDraft(draftKey)
      }
    }
    if (workflow.isTemporary) {
      forgetNodeHistories(workflow)
      clearThumbnail(workflow.key)
      delete workflowLookup.value[workflow.path]
      workflow.releaseGraph()
    } else {
      const meta = getProjectWorkflowMeta(workflow.instanceId)
      if (meta?.loadedVersion !== undefined) {
        setProjectWorkflowMeta(workflow.instanceId, {
          ...meta,
          loadedVersion: undefined,
          versionId: undefined,
        })
      }
      workflow.isModified = false
      workflow.unload()
    }
  }

  /**
   * Get the workflow at the given index shift from the active workflow.
   * @param shift The shift to the next workflow. Positive for next, negative for previous.
   * @returns The next workflow or null if the shift is out of bounds.
   */
  const openedWorkflowIndexShift = (shift: number): ComfyWorkflow | null => {
    const index = openWorkflows.value.findIndex(
      (workflow) => workflow.path === activeWorkflow.value?.path,
    )

    if (index !== -1) {
      const length = openWorkflows.value.length
      const nextIndex = (index + shift + length) % length
      const nextWorkflow = openWorkflows.value[nextIndex]
      return nextWorkflow
    }
    return null
  }

  /**
   * Get the most recently active workflow from history (excluding current).
   * Lazily cleans invalid paths from history.
   * @returns The most recent valid workflow or null if none found.
   */
  const getMostRecentWorkflow = (): ComfyWorkflow | null => {
    const currentPath = activeWorkflow.value?.path
    const validPaths: string[] = []

    // Scan backwards through history
    for (let i = tabActivationHistory.value.length - 1; i >= 0; i--) {
      const path = tabActivationHistory.value[i]

      // Skip current workflow
      if (path === currentPath) continue

      // Check if workflow is still open
      if (openWorkflowPathSet.value.has(path)) {
        validPaths.unshift(path)
        const workflow = getWorkflowByPath(path)
        {
          // Lazy cleanup: keep only valid paths
          tabActivationHistory.value = validPaths
          return workflow
        }
      }
    }

    // Cleanup: no valid workflows found, clear history
    tabActivationHistory.value = []
    return null
  }

  const persistedWorkflows = computed(() =>
    Array.from(workflows.value).filter(
      (workflow) =>
        workflow.isPersisted &&
        !workflow.path.startsWith('subgraphs/') &&
        belongsToActiveProject(workflow),
    ),
  )

  const forkProjectWorkflow = async (
    workflow: ComfyWorkflow,
    name: string,
  ): Promise<ComfyWorkflow | null> => {
    if (workflow.isTemporary) return null
    const meta = getProjectWorkflowMeta(workflow.instanceId)
    if (!meta) return null
    const forked = await detachOnNotFound(
      projectWorkflowsApi.fork(
        meta.id,
        { source_version: meta.latestVersion, name },
        meta.projectId,
      ),
      () => detachMissingWorkflow(workflow),
    )
    const path = getUnconflictedPath(projectWorkflowPath(forked))
    const duplicate = new ComfyWorkflow({
      path,
      modified: parseWorkflowTimestamp(forked.updated_at),
      size: 0,
    })
    bumpDeleteRestorableRevision(duplicate.instanceId)
    setProjectWorkflowMeta(duplicate.instanceId, {
      id: forked.id,
      projectId: forked.project_id ?? meta.projectId,
      delete_restorable: forked.delete_restorable,
      latestVersion: forked.latest_version,
    })
    workflowLookup.value[duplicate.path] = duplicate
    return duplicate
  }

  const allocateUniquePath = (
    row: WorkflowResponse,
    usedPaths: Set<string>,
  ): string => {
    const basePath = projectWorkflowPath(row)
    if (!usedPaths.has(basePath)) {
      usedPaths.add(basePath)
      return basePath
    }
    const { directory, filename, suffix } = getPathDetails(basePath)
    let counter = 2
    let candidate = `${directory}/${filename} (${counter}).${suffix}`
    while (usedPaths.has(candidate)) {
      counter++
      candidate = `${directory}/${filename} (${counter}).${suffix}`
    }
    usedPaths.add(candidate)
    return candidate
  }

  const moveWorkflowPathInStore = (workflow: ComfyWorkflow, path: string) => {
    const oldPath = workflow.path
    if (oldPath === path) return
    if (toRaw(workflowLookup.value[oldPath]) === toRaw(workflow)) {
      delete workflowLookup.value[oldPath]
    }
    workflow.updatePath(path)
    workflowLookup.value[path] = workflow
    const openIndex = openWorkflowPaths.value.indexOf(oldPath)
    if (openIndex !== -1) {
      openWorkflowPaths.value.splice(openIndex, 1, path)
    }
  }

  const refreshSyncedProjectMetadata = (
    existing: ComfyWorkflow,
    row: WorkflowResponse,
    projectId: string,
  ): boolean => {
    const previousMeta = getProjectWorkflowMeta(existing.instanceId)
    const versionChanged = previousMeta?.latestVersion !== row.latest_version
    bumpDeleteRestorableRevision(existing.instanceId)
    setProjectWorkflowMeta(existing.instanceId, {
      id: row.id,
      projectId: row.project_id ?? projectId,
      delete_restorable: row.delete_restorable,
      latestVersion: row.latest_version,
      loadedVersion: previousMeta?.loadedVersion,
      versionId: previousMeta?.versionId,
    })
    return versionChanged
  }

  const updateSyncedProjectWorkflow = (
    existing: ComfyWorkflow,
    row: WorkflowResponse,
    path: string,
    projectId: string,
  ) => {
    const isActiveWorkflow = activeWorkflow.value?.path === existing.path
    moveWorkflowPathInStore(existing, path)

    const versionChanged = refreshSyncedProjectMetadata(
      existing,
      row,
      projectId,
    )
    if (!isActiveWorkflow && existing.isModified) return

    const nextLastModified = Math.max(
      existing.lastModified,
      parseWorkflowTimestamp(row.updated_at),
    )
    const isMetadataUnchanged =
      !versionChanged && nextLastModified === existing.lastModified
    if (isMetadataUnchanged) return

    existing.lastModified = nextLastModified
    if (isActiveWorkflow) return

    const meta = getProjectWorkflowMeta(existing.instanceId)
    if (meta) {
      setProjectWorkflowMeta(existing.instanceId, {
        ...meta,
        loadedVersion: undefined,
        versionId: undefined,
      })
    }
    existing.unload()
  }

  const pruneRemovedProjectWorkflows = (keptInstanceIds: Set<string>) => {
    for (const [path, workflow] of Object.entries(workflowLookup.value)) {
      if (workflow.isTemporary) continue
      if (keptInstanceIds.has(workflow.instanceId)) continue
      if (isActive(workflow) || workflow.isModified) continue
      openWorkflowPaths.value = openWorkflowPaths.value.filter(
        (openPath) => openPath !== path,
      )
      workflow.unload()
      deleteProjectWorkflowMeta(workflow.instanceId)
      delete workflowLookup.value[path]
    }
  }

  const indexProjectWorkflows = (projectId: string) => {
    const existingByRemoteId = new Map<string, ComfyWorkflow>()
    for (const workflow of Object.values(workflowLookup.value)) {
      const meta = getProjectWorkflowMeta(workflow.instanceId)
      if (meta?.projectId === projectId) {
        existingByRemoteId.set(meta.id, workflow)
      }
    }
    return existingByRemoteId
  }

  const collectRetainedExternalPaths = (projectId: string): Set<string> => {
    const usedPaths = new Set<string>()
    for (const [path, workflow] of Object.entries(workflowLookup.value)) {
      const meta = getProjectWorkflowMeta(workflow.instanceId)
      if (meta?.projectId === projectId) continue
      if (workflow.isTemporary || isActive(workflow) || workflow.isModified) {
        usedPaths.add(path)
      }
    }
    return usedPaths
  }

  const upsertSyncedProjectRow = (
    row: WorkflowResponse,
    path: string,
    projectId: string,
    existingByRemoteId: Map<string, ComfyWorkflow>,
  ): string => {
    const existing = existingByRemoteId.get(row.id)
    if (existing) {
      updateSyncedProjectWorkflow(existing, row, path, projectId)
      return existing.instanceId
    }
    const workflow = new ComfyWorkflow({
      path,
      modified: parseWorkflowTimestamp(row.updated_at),
      size: 0,
    })
    bumpDeleteRestorableRevision(workflow.instanceId)
    setProjectWorkflowMeta(workflow.instanceId, {
      id: row.id,
      projectId: row.project_id ?? projectId,
      delete_restorable: row.delete_restorable,
      latestVersion: row.latest_version,
    })
    workflowLookup.value[path] = workflow
    return workflow.instanceId
  }

  const syncProjectWorkflows = async (
    projectId: string,
    generation: number,
  ) => {
    const rows = await projectWorkflowsApi.list()
    if (generation !== syncGeneration || activeProjectId() !== projectId) return

    const existingByRemoteId = indexProjectWorkflows(projectId)
    const usedPaths = collectRetainedExternalPaths(projectId)
    const keptInstanceIds = new Set<string>()

    for (const row of rows) {
      const path = allocateUniquePath(row, usedPaths)
      keptInstanceIds.add(
        upsertSyncedProjectRow(row, path, projectId, existingByRemoteId),
      )
    }

    pruneRemovedProjectWorkflows(keptInstanceIds)
  }

  const updateSyncedUserDataWorkflow = (
    existingWorkflow: ComfyWorkflow,
    file: { modified: number; size: number },
  ) => {
    const isActiveWorkflow =
      activeWorkflow.value?.path === existingWorkflow.path

    if (!isActiveWorkflow && existingWorkflow.isModified) return

    const nextLastModified = Math.max(
      existingWorkflow.lastModified,
      file.modified,
    )

    const isMetadataUnchanged =
      nextLastModified === existingWorkflow.lastModified &&
      file.size === existingWorkflow.size

    if (!isMetadataUnchanged) {
      existingWorkflow.lastModified = nextLastModified
      existingWorkflow.size = file.size
    }

    if (!isActiveWorkflow && !isMetadataUnchanged) {
      existingWorkflow.unload()
    }
  }

  const discardUnretainedWorkflow = (workflow: ComfyWorkflow, path: string) => {
    openWorkflowPaths.value = openWorkflowPaths.value.filter(
      (openPath) => openPath !== path,
    )
    workflow.unload()
    deleteProjectWorkflowMeta(workflow.instanceId)
    delete workflowLookup.value[path]
  }

  const reconcileUserDataFileInLiveLookup = (file: {
    path: string
    modified: number
    size: number
  }) => {
    if (Object.hasOwn(workflowLookup.value, file.path)) {
      const occupant = workflowLookup.value[file.path]
      if (occupant.isTemporary) return
      if (!getProjectWorkflowMeta(occupant.instanceId)) {
        updateSyncedUserDataWorkflow(occupant, file)
        return
      }
      if (isActive(occupant) || occupant.isModified) {
        moveWorkflowPathInStore(occupant, getUnconflictedPath(occupant.path))
      } else {
        discardUnretainedWorkflow(occupant, file.path)
      }
    }
    workflowLookup.value[file.path] = new ComfyWorkflow({
      path: file.path,
      modified: file.modified,
      size: file.size,
    })
  }

  const pruneRemovedUserDataEntries = (filePaths: Set<string>) => {
    for (const [path, workflow] of Object.entries(workflowLookup.value)) {
      if (workflow.isTemporary || isActive(workflow) || workflow.isModified) {
        continue
      }
      if (getProjectWorkflowMeta(workflow.instanceId) || !filePaths.has(path)) {
        discardUnretainedWorkflow(workflow, path)
      }
    }
  }

  const syncUserDataWorkflows = async (
    dir: string,
    generation: number,
    projectsAvailable: boolean,
  ) => {
    const fullDir = dir ? 'workflows/' + dir : 'workflows'
    if (!projectsAvailable) {
      await syncEntities(
        fullDir,
        workflowLookup.value,
        (file) =>
          new ComfyWorkflow({
            path: file.path,
            modified: file.modified,
            size: file.size,
          }),
        updateSyncedUserDataWorkflow,
        (workflow) => workflow.isTemporary,
        (workflow, path) => {
          if (isActive(workflow)) return false
          openWorkflowPaths.value = openWorkflowPaths.value.filter(
            (openPath) => openPath !== path,
          )
          workflow.unload()
          deleteProjectWorkflowMeta(workflow.instanceId)
          return true
        },
      )
      return
    }

    const files = (await api.listUserDataFullInfo(fullDir)).map((file) => ({
      ...file,
      path: `${fullDir}/${file.path}`,
    }))
    if (generation !== syncGeneration || activeProjectId() !== undefined) return

    for (const file of files) {
      reconcileUserDataFileInLiveLookup(file)
    }
    pruneRemovedUserDataEntries(new Set(files.map((file) => file.path)))
  }

  const handleSyncWorkflowsError = (
    error: unknown,
    projectsAvailable: boolean,
  ): SyncWorkflowsOutcome => {
    if (isAbortError(error)) return 'superseded'
    if (error instanceof UnauthorizedError) return 'reported'
    if (
      projectsAvailable &&
      error instanceof WorkspaceApiError &&
      (error.status === 403 || error.status === 404)
    ) {
      useErrorHandling().toastErrorHandler(formatProjectWorkflowError(error))
      return 'reported'
    }
    reportError(error, {
      surface: 'graph',
      errorType: 'error_listing_workflows',
    })
    return 'failed'
  }

  const isSyncReady = ref(false)
  const isSyncLoading = ref(false)
  let syncGeneration = 0

  async function syncWorkflowsOutcome(
    dir: string = '',
  ): Promise<SyncWorkflowsOutcome> {
    const projectsAvailable = useProjectsStore().available
    const generation = ++syncGeneration
    const projectId = activeProjectId()
    isSyncLoading.value = true
    try {
      await (projectId !== undefined
        ? syncProjectWorkflows(projectId, generation)
        : syncUserDataWorkflows(dir, generation, projectsAvailable))
      const current = !projectsAvailable || generation === syncGeneration
      if (current) isSyncReady.value = true
      return current ? 'synced' : 'superseded'
    } catch (error) {
      if (!projectsAvailable || generation === syncGeneration) {
        return handleSyncWorkflowsError(error, projectsAvailable)
      }
      return 'superseded'
    } finally {
      if (!projectsAvailable || generation === syncGeneration) {
        isSyncLoading.value = false
      }
    }
  }

  async function syncWorkflowsResult(dir: string = ''): Promise<boolean> {
    return (await syncWorkflowsOutcome(dir)) === 'synced'
  }

  async function syncWorkflows(dir: string = ''): Promise<void> {
    await syncWorkflowsOutcome(dir)
  }

  async function loadWorkflows(): Promise<void> {
    if (isSyncReady.value) return

    if (isSyncLoading.value) {
      await until(isSyncLoading).toBe(false)
      return
    }

    await syncWorkflows()
  }

  const bookmarkStore = useWorkflowBookmarkStore()
  const bookmarkedWorkflows = computed(() =>
    activeProjectId() !== undefined
      ? []
      : workflows.value.filter((workflow) =>
          bookmarkStore.isBookmarked(workflow.path),
        ),
  )
  const modifiedWorkflows = computed(() =>
    workflows.value.filter((workflow) => workflow.isModified),
  )

  /** A filesystem operation is currently in progress (e.g. save, rename, delete) */
  const isBusy = ref<boolean>(false)
  const workflowRenamed = createEventHook<ComfyWorkflow>()
  const workflowSavedAs = createEventHook<WorkflowSavedAsEvent>()
  const userActivation = createEventHook<ComfyWorkflow>()
  function reportActivationError(error: unknown) {
    return reportError(error, {
      surface: 'graph',
      errorType: 'user_activation_listener_failure',
      level: 'warning',
    })
  }
  const { moveWorkflowThumbnail, clearThumbnail } = useWorkflowThumbnail()

  const pendingRenames = new Map<ComfyWorkflow, Promise<WorkflowRenameResult>>()

  const isPathClaimable = (workflow: ComfyWorkflow, path: string): boolean => {
    const scope = useWorkflowDraftStoreV2().getScope()
    return !(
      isUnrecoveredDraftPath(scope, path) &&
      projectWorkflowDraftKey(workflow) !== path
    )
  }

  const renameWorkflow = async (
    workflow: ComfyWorkflow,
    newPath: string,
  ): Promise<WorkflowRenameResult> => {
    if (!isPathClaimable(workflow, newPath)) return false
    for (;;) {
      const occupant = getWorkflowByPath(newPath)
      if (!occupant || toRaw(occupant) === toRaw(workflow)) break
      if (occupant.path === newPath) return false
      const holderRename = pendingRenames.get(toRaw(occupant))
      if (!holderRename) break
      await holderRename.catch(() => false)
    }
    const key = toRaw(workflow)
    const rename = applyRename(workflow, newPath)
    pendingRenames.set(key, rename)
    try {
      return await rename
    } finally {
      if (pendingRenames.get(key) === rename) pendingRenames.delete(key)
    }
  }

  const applyRename = async (
    workflow: ComfyWorkflow,
    newPath: string,
  ): Promise<WorkflowRenameResult> => {
    isBusy.value = true
    try {
      const oldPath = workflow.path
      const oldKey = workflow.key
      const oldDraftKey = projectWorkflowDraftKey(workflow)
      const draftStore = useWorkflowDraftStoreV2()

      await workflow.rename(newPath)
      void workflowRenamed.trigger(workflow)

      if (toRaw(workflowLookup.value[oldPath]) === toRaw(workflow))
        delete workflowLookup.value[oldPath]
      workflowLookup.value[workflow.path] = workflow
      const openIndex = openWorkflowPaths.value.indexOf(oldPath)
      if (openIndex !== -1) {
        openWorkflowPaths.value.splice(openIndex, 1, workflow.path)
      }

      const newDraftKey = projectWorkflowDraftKey(workflow)
      if (
        oldDraftKey !== newDraftKey &&
        !isUnrecoveredDraftPath(draftStore.getScope(), oldDraftKey)
      ) {
        draftStore.moveDraft(oldDraftKey, newDraftKey, workflow.key)
      }

      const newKey = workflow.key
      moveWorkflowThumbnail(oldKey, newKey)
      if (getProjectWorkflowMeta(workflow.instanceId)) return true
      return (await bookmarkStore.moveBookmark(oldPath, newPath))
        ? true
        : 'bookmarks-not-updated'
    } finally {
      isBusy.value = false
    }
  }

  const deleteWorkflow = async (
    workflow: ComfyWorkflow,
    { onFileRemoved }: { onFileRemoved?: () => void } = {},
  ) => {
    isBusy.value = true
    try {
      const isProjectWorkflow = Boolean(
        getProjectWorkflowMeta(workflow.instanceId),
      )
      const draftKey = projectWorkflowDraftKey(workflow)
      await workflow.delete()
      onFileRemoved?.()
      useWorkflowDraftStoreV2().removeDraft(draftKey)
      const unbookmarked = isProjectWorkflow
        ? true
        : await bookmarkStore.setBookmarked(workflow.path, false)
      clearThumbnail(workflow.key)
      detachWorkflow(workflow)
      return unbookmarked
    } finally {
      isBusy.value = false
    }
  }

  /**
   * Save a workflow, loading it first unless it is active.
   * @param workflow The workflow to save.
   */
  const saveWorkflow = async (
    workflow: ComfyWorkflow,
    options: { overwrite?: boolean } = {},
  ) => {
    isBusy.value = true
    try {
      if (!workflow.isLoaded && !isActive(workflow)) await workflow.load()
      await workflow.save(options)
      // Synchronously detach and re-attach to force refresh the tree objects
      // without an async gap that would cause the tab to disappear.
      const openIndex = detachWorkflow(workflow)
      attachWorkflow(workflow, openIndex)
    } finally {
      isBusy.value = false
    }
  }

  const tabsRestored = ref(false)
  const markTabsRestored = () => {
    tabsRestored.value = true
  }

  /** @see WorkflowStore.isSubgraphActive */
  const isSubgraphActive = ref(false)

  /** @see WorkflowStore.activeSubgraph */
  const activeSubgraph = shallowRef<Raw<Subgraph>>()

  /** @see WorkflowStore.updateActiveGraph */
  const updateActiveGraph = () => {
    const canvas = useApp().canvasOrUndefined
    if (!canvas) return
    const subgraph = canvas.subgraph
    activeSubgraph.value = subgraph ? markRaw(subgraph) : undefined

    isSubgraphActive.value = isSubgraph(subgraph)
  }

  const subgraphNodeIdToSubgraph = (id: string, graph: LGraph | Subgraph) => {
    const parsedNodeId = parseNodeId(id)
    if (!parsedNodeId) return
    const node = graph.getNodeById(parsedNodeId)
    if (node?.isSubgraphNode()) return node.subgraph
  }

  const getSubgraphsFromInstanceIds = (
    currentGraph: LGraph | Subgraph,
    subgraphNodeIds: string[],
  ): Subgraph[] | undefined => {
    const currentPart = subgraphNodeIds.at(0)
    const remainingParts = subgraphNodeIds.slice(1)
    if (currentPart === undefined) return []

    const subgraph = subgraphNodeIdToSubgraph(currentPart, currentGraph)
    if (subgraph === undefined) return

    const childSubgraphs = getSubgraphsFromInstanceIds(subgraph, remainingParts)
    return childSubgraphs ? [subgraph, ...childSubgraphs] : undefined
  }

  //FIXME: use existing util function
  const executionIdToCurrentId = (id: string): string | undefined => {
    const subgraph = activeSubgraph.value

    // Short-circuit: ID belongs to the parent workflow / no active subgraph
    if (!id.includes(':')) {
      return !subgraph ? id : undefined
    } else if (!subgraph) {
      return
    }

    const executionPath = parseNodeExecutionId(id)?.map(String)
    if (!executionPath) return

    const nodeId = executionPath.at(-1)
    if (nodeId === undefined) return

    const subgraphs = getSubgraphsFromInstanceIds(
      useApp().rootGraph,
      executionPath.slice(0, -1),
    )
    if (subgraphs?.at(-1) === subgraph) return nodeId
  }

  watch(activeWorkflow, updateActiveGraph)

  /**
   * Convert a node ID to a NodeLocatorId
   * @param nodeId The local node ID
   * @param subgraph The subgraph containing the node (defaults to active subgraph)
   * @returns The NodeLocatorId
   */
  const nodeIdToNodeLocatorId = (
    nodeId: NodeId,
    subgraph?: Subgraph,
  ): NodeLocatorId => {
    const targetSubgraph = subgraph ?? activeSubgraph.value
    if (!targetSubgraph) {
      return createNodeLocatorId(null, nodeId)
    }

    return createNodeLocatorId(targetSubgraph.id, nodeId)
  }
  /**
   * Convert a node to a NodeLocatorId
   * Does not assume the node resides in  the active graph
   * @param The actual node instance
   * @returns The NodeLocatorId (for root graph nodes, returns the node ID as-is)
   */
  const nodeToNodeLocatorId = (node: LGraphNode): NodeLocatorId => {
    if (isSubgraph(node.graph))
      return createNodeLocatorId(node.graph.id, node.id)
    return createNodeLocatorId(null, node.id)
  }

  /**
   * Extract the node ID from a NodeLocatorId
   * @param locatorId The NodeLocatorId
   * @returns The local node ID
   */
  const nodeLocatorIdToNodeId = (locatorId: NodeLocatorId): NodeId | null =>
    parseNodeLocatorId(locatorId)?.localNodeId ?? null

  /**
   * Convert a NodeLocatorId to an execution ID for a specific context
   * @param locatorId The NodeLocatorId
   * @param targetSubgraph The subgraph context (defaults to active subgraph)
   * @returns The execution ID or null if the node is not accessible from the target context
   */
  const nodeLocatorIdToNodeExecutionId = (
    locatorId: NodeLocatorId,
    targetSubgraph?: Subgraph,
  ): NodeExecutionId | null => {
    const parsed = parseNodeLocatorId(locatorId)
    if (!parsed) return null

    const { subgraphUuid, localNodeId } = parsed

    // If no subgraph UUID, this is a root graph node
    if (!subgraphUuid) {
      return createLeafNodeExecutionId(localNodeId)
    }

    // Find the path from root to the subgraph with this UUID
    const findSubgraphPath = (
      graph: LGraph | Subgraph,
      targetUuid: string,
      path: NodeId[] = [],
    ): NodeId[] | null => {
      if (isSubgraph(graph) && graph.id === targetUuid) {
        return path
      }

      for (const node of graph._nodes) {
        if (node.isSubgraphNode()) {
          const result = findSubgraphPath(node.subgraph, targetUuid, [
            ...path,
            node.id,
          ])
          if (result) return result
        }
      }

      return null
    }

    const path = findSubgraphPath(useApp().rootGraph, subgraphUuid)
    if (!path) return null

    // If we have a target subgraph, check if the path goes through it
    if (
      targetSubgraph &&
      !path.some((_, idx) => {
        const subgraphs = getSubgraphsFromInstanceIds(
          useApp().rootGraph,
          path.slice(0, idx + 1).map((id) => String(id)),
        )
        return subgraphs?.at(-1) === targetSubgraph
      })
    ) {
      return null
    }

    return tryNormalizeNodeExecutionId([...path, localNodeId].join(':'))
  }

  return {
    provideChangeTracker,
    activeWorkflow,
    attachWorkflow,
    forkProjectWorkflow,
    isActive,
    openWorkflows,
    openedWorkflowIndexShift,
    getMostRecentWorkflow,
    openWorkflow,
    openWorkflowsInBackground,
    isOpen,
    isBusy,
    closeWorkflow,
    createTemporary,
    createNewTemporary,
    isPathClaimable,
    renameWorkflow,
    onWorkflowRenamed: workflowRenamed.on,
    onWorkflowSavedAs: workflowSavedAs.on,
    /** Announces that `target` is the file Save As made from `source`. */
    reportSavedAs: (source: ComfyWorkflow, target: ComfyWorkflow) =>
      void workflowSavedAs.trigger({ source, target }),
    onWorkflowForgotten: workflowForgotten.on,
    onUserActivation: (listener: (workflow: ComfyWorkflow) => unknown) =>
      userActivation.on(async (workflow) => {
        try {
          await listener(workflow)
        } catch (error) {
          reportActivationError(error)
        }
      }),
    reportUserActivation: (workflow: ComfyWorkflow) =>
      void userActivation.trigger(workflow),
    deleteWorkflow,
    saveAs,
    saveWorkflow,
    reorderWorkflows,

    workflows,
    bookmarkedWorkflows,
    persistedWorkflows,
    modifiedWorkflows,
    getWorkflowByPath,
    syncWorkflows,
    syncWorkflowsResult,
    syncWorkflowsOutcome,
    isSyncLoading,
    loadWorkflows,

    tabsRestored: computed(() => tabsRestored.value),
    markTabsRestored,
    isSubgraphActive,
    activeSubgraph,
    updateActiveGraph,
    executionIdToCurrentId,
    nodeIdToNodeLocatorId,
    nodeToNodeLocatorId,
    nodeLocatorIdToNodeId,
    nodeLocatorIdToNodeExecutionId,
  }
}) satisfies () => WorkflowStore
