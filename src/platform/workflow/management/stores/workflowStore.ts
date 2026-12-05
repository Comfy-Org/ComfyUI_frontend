import { union } from 'es-toolkit/compat'
import { createEventHook, until, useAsyncState } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, markRaw, ref, shallowRef, toRaw, watch } from 'vue'
import type { Raw } from 'vue'

import { assert } from '@/base/assert'
import { t } from '@/i18n'
import { showDraftSaveFailedToast } from '@/platform/workflow/persistence/draftSaveFailureToast'
import type {
  LGraph,
  LGraphNode,
  Subgraph
} from '@/lib/litegraph/src/litegraph'
import {
  areWorkflowIdsEquivalent,
  ensureWorkflowId,
  getLegacyWorkflowId
} from '@/platform/workflow/core/utils/workflowId'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowDraftStoreV2 } from '@/platform/workflow/persistence/stores/workflowDraftStoreV2'
// oxlint-disable-next-line comfy/no-restricted-paths
import { useWorkflowThumbnail } from '@/renderer/core/thumbnail/useWorkflowThumbnail'
import { UnauthorizedError } from '@comfyorg/api-client/ComfyApi'
import { useApp } from '@/scripts/appInstance'
import { getDefaultWorkflow } from '@/platform/workflow/core/services/defaultWorkflowService'
import { useDialogService } from '@/services/dialogService'
import { useWidgetHistoryStore } from '@/stores/widgetHistoryStore'
import { reportError } from '@comfyorg/telemetry/reportError'
import type {
  NodeExecutionId,
  NodeLocatorId
} from '@comfyorg/graph-model/nodeIdentification'
import {
  createLeafNodeExecutionId,
  createNodeLocatorId,
  parseNodeExecutionId,
  parseNodeLocatorId,
  tryNormalizeNodeExecutionId
} from '@comfyorg/graph-model/nodeIdentification'
import { parseNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { generateUUID, getPathDetails } from '@/utils/formatUtil'
import { syncEntities } from '@/utils/syncUtil'
import { isSubgraph } from '@/utils/typeGuardUtil'
import {
  ComfyWorkflow,
  registerWorkflowRuntime,
  reportWorkflowStateAnomaly
} from './comfyWorkflow'
import type {
  ChangeTrackerConstructor,
  LoadedComfyWorkflow
} from './comfyWorkflow'
import { useWorkflowBookmarkStore } from './workflowBookmarkStore'
import type { WorkflowRenameResult, WorkflowStore } from './workflowStoreTypes'
export { ComfyWorkflow, type LoadedComfyWorkflow }

/** A list field that is either absent or present and empty. */
function isEmptyList(value: unknown): boolean {
  return value === undefined || (Array.isArray(value) && value.length === 0)
}

/**
 * Whether serialized workflow state has nothing in it: no nodes and no groups.
 * Anything that is not a JSON object with list fields counts as content.
 */
function isEmptyState(state: unknown): boolean {
  if (state === null || typeof state !== 'object' || Array.isArray(state))
    return false
  const { nodes, groups } = state as { nodes?: unknown; groups?: unknown }
  return isEmptyList(nodes) && isEmptyList(groups)
}

/** The state cached for a tab that is not loaded, or `null` if unreadable. */
function parseCachedState(content: string | null): unknown {
  if (content === null) return null
  try {
    return JSON.parse(content)
  } catch {
    return null
  }
}

export const useWorkflowStore = defineStore('workflow', () => {
  let changeTrackerClass: ChangeTrackerConstructor | undefined

  function provideChangeTracker(tracker: ChangeTrackerConstructor): void {
    changeTrackerClass = tracker
  }

  function providedChangeTracker(): ChangeTrackerConstructor {
    assert(
      changeTrackerClass,
      'No change tracker provided; call provideChangeTracker before loading workflows'
    )
    return changeTrackerClass
  }

  registerWorkflowRuntime({
    createChangeTracker: (workflow, initialState) =>
      new (providedChangeTracker())(workflow, initialState),
    graphEqual: (a, b) => providedChangeTracker().graphEqual(a, b),
    getDraftScope: () => useWorkflowDraftStoreV2().getScope(),
    getDraft: (path) => useWorkflowDraftStoreV2().getDraft(path),
    saveDraft(workflow, state) {
      try {
        const saved = useWorkflowDraftStoreV2().saveDraft(
          workflow.path,
          JSON.stringify(state),
          { name: workflow.key, isTemporary: workflow.isTemporary },
          { minUpdatedAt: workflow.lastModified }
        )
        if (saved) return
      } catch (error) {
        reportError(error, {
          surface: 'graph',
          errorType: 'error_persisting_workflow_draft'
        })
      }
      showDraftSaveFailedToast()
    },
    removeDraft: (path) => useWorkflowDraftStoreV2().removeDraft(path),
    markDraftUsed: (path) => useWorkflowDraftStoreV2().markDraftUsed(path),
    isDraftPersistenceEnabled: () =>
      useSettingStore().get('Comfy.Workflow.Persist'),
    forgetNodeHistories: (rootGraphId) =>
      useWidgetHistoryStore().clearWorkflow(rootGraphId),
    async promptSave(workflow) {
      try {
        return await useDialogService().prompt({
          title: t(workflow.saveNamePrompt.title),
          message: t(workflow.saveNamePrompt.message),
          defaultValue: workflow.filename
        })
      } catch (error) {
        reportError(error, {
          surface: 'graph',
          errorType: 'error_loading_dialog_service_prompt_save'
        })
        return null
      }
    }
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
        (path) => path !== workflow.path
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
    Object.values(workflowLookup.value)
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
      .filter((workflow) => workflow !== null)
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
   * The tab that opening `opening` may replace: the only open tab, when it is
   * temporary, unmodified, and has no nodes or groups.
   */
  const reusableEmptyTab = (opening: ComfyWorkflow): ComfyWorkflow | null => {
    if (openWorkflowPaths.value.length !== 1) return null
    const onlyPath = openWorkflowPaths.value[0]
    if (onlyPath === opening.path) return null
    const tab = getWorkflowByPath(onlyPath)
    if (!tab || !tab.isTemporary || tab.isModified) return null
    const state = tab.activeState ?? parseCachedState(tab.content)
    return isEmptyState(state) ? tab : null
  }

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
      path: unknown
    ): path is keyof typeof workflowLookup.value =>
      typeof path === 'string' && path in workflowLookup.value

    openWorkflowPaths.value = union(
      left,
      openWorkflowPaths.value,
      right
    ).filter(isValidPath)
  }

  /**
   * Set the workflow as the active workflow.
   * @param workflow The workflow to open.
   */
  const openWorkflow = async (
    workflow: ComfyWorkflow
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
          { isActive: true }
        )
    }

    const replacedTab = reusableEmptyTab(workflow)
    const addedTab = !openWorkflowPaths.value.includes(workflow.path)
    if (addedTab) openWorkflowPaths.value.push(workflow.path)
    const graphState = useApp().rootGraphOrUndefined?.state
    const loadedWorkflow = await workflow.load().catch((error: unknown) => {
      if (addedTab) {
        openWorkflowPaths.value = openWorkflowPaths.value.filter(
          (path) => path !== workflow.path
        )
      }
      throw error
    })
    if (graphState !== useApp().rootGraphOrUndefined?.state) {
      throw new DOMException('Workflow load was replaced', 'AbortError')
    }
    activeWorkflow.value = loadedWorkflow
    useApp().canvas.bg_tint = loadedWorkflow.tintCanvasBg

    const historyIndex = tabActivationHistory.value.indexOf(workflow.path)
    if (historyIndex !== -1) {
      tabActivationHistory.value.splice(historyIndex, 1)
    }
    tabActivationHistory.value.push(workflow.path)
    if (tabActivationHistory.value.length > MAX_HISTORY_SIZE) {
      tabActivationHistory.value.shift()
    }

    // The blank tab is what the opened workflow replaces, so it must not stay
    // behind as a second tab. Close it through the store: the service's close
    // would load yet another replacement.
    if (replacedTab) await closeWorkflow(replacedTab)

    return loadedWorkflow
  }

  const getUnconflictedPath = (basePath: string): string => {
    const { directory, filename, suffix } = getPathDetails(basePath)
    let counter = 2
    let newPath = basePath
    while (Object.hasOwn(workflowLookup.value, newPath)) {
      newPath = `${directory}/${filename} (${counter}).${suffix}`
      counter++
    }
    return newPath
  }
  const saveAs = (
    existingWorkflow: ComfyWorkflow,
    path: string
  ): ComfyWorkflow => {
    existingWorkflow.changeTracker?.prepareForSave()
    const id = generateUUID()
    const state = JSON.parse(
      JSON.stringify(existingWorkflow.activeState)
    ) as ComfyWorkflowJSON
    state.id = id

    const workflow: ComfyWorkflow =
      new (existingWorkflow.constructor as typeof ComfyWorkflow)({
        path,
        modified: Date.now(),
        size: -1
      })
    workflow.initialMode = existingWorkflow.initialMode
    workflow.originalContent = workflow.content = JSON.stringify(state)
    workflowLookup.value[workflow.path] = workflow
    return workflow
  }

  /**
   * Helper to create a new temporary workflow
   */
  const createNewWorkflow = (
    path: string,
    workflowData?: ComfyWorkflowJSON
  ): ComfyWorkflow => {
    const workflow = new ComfyWorkflow({
      path,
      modified: Date.now(),
      size: -1
    })
    workflow.legacyId = getLegacyWorkflowId(workflowData?.id)

    const initialWorkflowData = ensureWorkflowId(
      workflowData ?? getDefaultWorkflow()
    )
    workflow.originalContent = workflow.content =
      JSON.stringify(initialWorkflowData)

    workflowLookup.value[workflow.path] = workflow
    return workflow
  }

  /**
   * Create a temporary workflow, attempting to reuse an existing workflow if conditions match
   */
  const createTemporary = (path?: string, workflowData?: ComfyWorkflowJSON) => {
    const fullPath = getUnconflictedPath(
      ComfyWorkflow.basePath + (path ?? 'Unsaved Workflow.json')
    )

    // Try to reuse an existing loaded workflow with the same filename
    // that is not stored in the workflows directory
    if (path && workflowData) {
      const existingWorkflow = workflows.value.find(
        (w) => w.fullFilename === path
      )
      if (
        existingWorkflow?.changeTracker &&
        !existingWorkflow.directory.startsWith(
          ComfyWorkflow.basePath.slice(0, -1)
        ) &&
        areWorkflowIdsEquivalent(
          existingWorkflow.activeState?.id,
          workflowData.id,
          existingWorkflow.legacyId
        )
      ) {
        existingWorkflow.legacyId ??= getLegacyWorkflowId(workflowData.id)
        existingWorkflow.changeTracker.reset(
          ensureWorkflowId(workflowData, existingWorkflow.activeState?.id)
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
    workflowData?: ComfyWorkflowJSON
  ): ComfyWorkflow => {
    const fullPath = getUnconflictedPath(
      ComfyWorkflow.basePath + (path ?? 'Unsaved Workflow.json')
    )
    return createNewWorkflow(fullPath, workflowData)
  }

  function forgetNodeHistories(workflow: ComfyWorkflow) {
    const rootGraphId = workflow.activeState?.id
    if (rootGraphId) useWidgetHistoryStore().clearWorkflow(rootGraphId)
  }

  const closeWorkflow = async (workflow: ComfyWorkflow) => {
    openWorkflowPaths.value = openWorkflowPaths.value.filter(
      (path) => path !== workflow.path
    )
    useWorkflowDraftStoreV2().removeDraft(workflow.path)
    if (workflow.isTemporary) {
      forgetNodeHistories(workflow)
      clearThumbnail(workflow.key)
      delete workflowLookup.value[workflow.path]
      workflow.releaseGraph()
    } else {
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
      (workflow) => workflow.path === activeWorkflow.value?.path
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
        workflow.isPersisted && !workflow.path.startsWith('subgraphs/')
    )
  )

  const {
    isReady: isSyncReady,
    isLoading: isSyncLoading,
    execute: executeSyncWorkflows
  } = useAsyncState(
    async (dir: string = '') => {
      await syncEntities(
        dir ? 'workflows/' + dir : 'workflows',
        workflowLookup.value,
        (file) =>
          new ComfyWorkflow({
            path: file.path,
            modified: file.modified,
            size: file.size
          }),
        (existingWorkflow, file) => {
          const isActiveWorkflow =
            activeWorkflow.value?.path === existingWorkflow.path

          if (!isActiveWorkflow && existingWorkflow.isModified) return

          const nextLastModified = Math.max(
            existingWorkflow.lastModified,
            file.modified
          )

          const isMetadataUnchanged =
            nextLastModified === existingWorkflow.lastModified &&
            file.size === existingWorkflow.size

          if (!isMetadataUnchanged) {
            existingWorkflow.lastModified = nextLastModified
            existingWorkflow.size = file.size
          }

          if (isActiveWorkflow) {
            return
          }

          if (isMetadataUnchanged) {
            return
          }

          existingWorkflow.unload()
        },
        /* exclude */ (workflow) => workflow.isTemporary,
        /* beforeDelete */ (workflow, path) => {
          if (isActive(workflow)) return false
          openWorkflowPaths.value = openWorkflowPaths.value.filter(
            (openPath) => openPath !== path
          )
          workflow.unload()
          return true
        }
      )
    },
    undefined,
    {
      immediate: false,
      onError: (error) => {
        if (error instanceof UnauthorizedError) return
        reportError(error, {
          surface: 'graph',
          errorType: 'error_listing_workflows'
        })
      }
    }
  )

  async function syncWorkflows(dir: string = '') {
    return executeSyncWorkflows(0, dir)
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
    workflows.value.filter((workflow) =>
      bookmarkStore.isBookmarked(workflow.path)
    )
  )
  const modifiedWorkflows = computed(() =>
    workflows.value.filter((workflow) => workflow.isModified)
  )

  /** A filesystem operation is currently in progress (e.g. save, rename, delete) */
  const isBusy = ref<boolean>(false)
  const workflowRenamed = createEventHook<ComfyWorkflow>()
  const userActivation = createEventHook<ComfyWorkflow>()
  function reportActivationError(error: unknown) {
    return reportError(error, {
      surface: 'graph',
      errorType: 'user_activation_listener_failure',
      level: 'warning'
    })
  }
  const { moveWorkflowThumbnail, clearThumbnail } = useWorkflowThumbnail()

  const pendingRenames = new Map<ComfyWorkflow, Promise<WorkflowRenameResult>>()

  const renameWorkflow = async (
    workflow: ComfyWorkflow,
    newPath: string
  ): Promise<WorkflowRenameResult> => {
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
    newPath: string
  ): Promise<WorkflowRenameResult> => {
    isBusy.value = true
    try {
      const oldPath = workflow.path
      const oldKey = workflow.key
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

      draftStore.moveDraft(oldPath, newPath, workflow.key)

      const newKey = workflow.key
      moveWorkflowThumbnail(oldKey, newKey)
      return (await bookmarkStore.moveBookmark(oldPath, newPath))
        ? true
        : 'bookmarks-not-updated'
    } finally {
      isBusy.value = false
    }
  }

  const deleteWorkflow = async (workflow: ComfyWorkflow) => {
    isBusy.value = true
    try {
      await workflow.delete()
      useWorkflowDraftStoreV2().removeDraft(workflow.path)
      const unbookmarked = await bookmarkStore.setBookmarked(
        workflow.path,
        false
      )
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
    options: { overwrite?: boolean } = {}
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
    subgraphNodeIds: string[]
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
      executionPath.slice(0, -1)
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
    subgraph?: Subgraph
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
    targetSubgraph?: Subgraph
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
      path: NodeId[] = []
    ): NodeId[] | null => {
      if (isSubgraph(graph) && graph.id === targetUuid) {
        return path
      }

      for (const node of graph._nodes) {
        if (node.isSubgraphNode()) {
          const result = findSubgraphPath(node.subgraph, targetUuid, [
            ...path,
            node.id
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
          path.slice(0, idx + 1).map((id) => String(id))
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
    renameWorkflow,
    onWorkflowRenamed: workflowRenamed.on,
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
    nodeLocatorIdToNodeExecutionId
  }
}) satisfies () => WorkflowStore
