import { until } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref, shallowRef } from 'vue'

import { t } from '@/i18n'
import { onRootGraphReleased } from '@/core/graph/rootGraphRelease'
import { useApp } from '@/scripts/appInstance'
import { isMissingWarningVisible } from '@/platform/settings/missingWarningVisibility'
import { useToast } from '@/components/ui/toast/toastStore'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { getAncestorExecutionIds } from '@comfyorg/graph-model/nodeIdentification'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'

/**
 * Missing model error state and interaction state.
 * Separated from executionErrorStore to keep domain boundaries clean.
 * The executionErrorStore composes from this store for aggregate error flags.
 */
export const useMissingModelStore = defineStore('missingModel', () => {
  const candidatesByRoot = ref(new Map<RootGraphId, MissingModelCandidate[]>())
  const isRefreshingMissingModels = ref(false)
  const scanningController = shallowRef<AbortController | null>(null)
  const workflowLoadsInProgress = ref(0)
  const isScanningMissingModels = computed(
    () => workflowLoadsInProgress.value > 0 || scanningController.value !== null
  )

  onScopeDispose(
    onRootGraphReleased((rootGraphId) => {
      abortVerification(rootGraphId)
      candidatesByRoot.value.delete(rootGraphId)
    })
  )

  /** Every candidate recorded for the root graph, or `null` when none are. */
  function missingModelCandidatesFor(
    rootGraphId: RootGraphId
  ): MissingModelCandidate[] | null {
    return candidatesByRoot.value.get(rootGraphId) ?? null
  }

  /** Candidates to display; `null` while the missing models warning is off. */
  function visibleMissingModelCandidatesFor(
    rootGraphId: RootGraphId
  ): MissingModelCandidate[] | null {
    return isMissingWarningVisible('models')
      ? missingModelCandidatesFor(rootGraphId)
      : null
  }

  function hasMissingModels(rootGraphId: RootGraphId): boolean {
    return !!visibleMissingModelCandidatesFor(rootGraphId)?.length
  }

  function missingModelCount(rootGraphId: RootGraphId): number {
    return visibleMissingModelCandidatesFor(rootGraphId)?.length ?? 0
  }

  /** Execution ids carrying a visible missing model, including promoted sources. */
  function missingModelNodeIds(rootGraphId: RootGraphId): Set<string> {
    const ids = new Set<string>()
    for (const m of visibleMissingModelCandidatesFor(rootGraphId) ?? []) {
      if (m.nodeId != null) ids.add(String(m.nodeId))
      if (m.sourceExecutionId != null) ids.add(String(m.sourceExecutionId))
    }
    return ids
  }

  /** Missing model execution ids together with every ancestor container id. */
  function missingModelAncestorExecutionIds(
    rootGraphId: RootGraphId
  ): Set<NodeExecutionId> {
    const ids = new Set<NodeExecutionId>()
    for (const nodeId of missingModelNodeIds(rootGraphId)) {
      for (const id of getAncestorExecutionIds(nodeId)) ids.add(id)
    }
    return ids
  }

  const modelExpandState = ref<Record<string, boolean>>({})
  const selectedLibraryModel = ref<Record<string, string>>({})
  const importTaskIds = ref<Record<string, string>>({})
  const folderPaths = ref<Record<string, string[]>>({})
  const fileSizes = ref<Record<string, number>>({})
  const gatedRepoUrls = ref<Record<string, string>>({})

  const verificationControllers = new Map<RootGraphId, AbortController>()

  /** Aborts the root graph's previous verification and starts tracking a new one. */
  function createVerificationAbortController(
    rootGraphId: RootGraphId
  ): AbortController {
    verificationControllers.get(rootGraphId)?.abort()
    const controller = new AbortController()
    verificationControllers.set(rootGraphId, controller)
    scanningController.value = controller
    controller.signal.addEventListener('abort', () => endScan(controller), {
      once: true
    })
    return controller
  }

  function abortVerification(rootGraphId: RootGraphId) {
    verificationControllers.get(rootGraphId)?.abort()
    verificationControllers.delete(rootGraphId)
  }

  function endScan(controller: AbortController) {
    if (scanningController.value === controller) scanningController.value = null
  }

  async function untilScanEnds() {
    await until(isScanningMissingModels).toBe(false)
  }

  async function whileWorkflowLoads<T>(load: () => Promise<T>): Promise<T> {
    workflowLoadsInProgress.value++
    try {
      return await load()
    } finally {
      workflowLoadsInProgress.value--
    }
  }

  function writeCandidates(
    rootGraphId: RootGraphId,
    candidates: MissingModelCandidate[]
  ) {
    if (candidates.length) candidatesByRoot.value.set(rootGraphId, candidates)
    else candidatesByRoot.value.delete(rootGraphId)
  }

  function setMissingModels(
    rootGraphId: RootGraphId,
    models: MissingModelCandidate[]
  ) {
    writeCandidates(rootGraphId, models)
  }

  function clearInteractionStateForName(name: string) {
    delete modelExpandState.value[name]
    delete selectedLibraryModel.value[name]
    delete importTaskIds.value[name]
  }

  function retainCandidates(
    rootGraphId: RootGraphId,
    keep: (candidate: MissingModelCandidate) => boolean
  ) {
    const current = candidatesByRoot.value.get(rootGraphId)
    if (!current) return
    const remaining = current.filter(keep)
    if (remaining.length === current.length) return
    writeCandidates(rootGraphId, remaining)
    const removedNames = new Set(
      current.filter((m) => !remaining.includes(m)).map((m) => m.name)
    )
    for (const name of removedNames) {
      if (!remaining.some((m) => m.name === name))
        clearInteractionStateForName(name)
    }
  }

  function removeMissingModelByNameOnNodes(
    rootGraphId: RootGraphId,
    modelName: string,
    nodeIds: Set<string>
  ) {
    retainCandidates(
      rootGraphId,
      (m) =>
        m.name !== modelName ||
        m.nodeId == null ||
        !nodeIds.has(String(m.nodeId))
    )
  }

  function removeMissingModelByWidget(
    rootGraphId: RootGraphId,
    nodeId: string,
    widgetName: string
  ) {
    retainCandidates(
      rootGraphId,
      (m) => !(String(m.nodeId) === nodeId && m.widgetName === widgetName)
    )
  }

  function removeMissingModelsByNodeId(
    rootGraphId: RootGraphId,
    nodeId: string
  ) {
    retainCandidates(rootGraphId, (m) => String(m.nodeId) !== nodeId)
  }

  /** Removes candidates whose node id starts with `prefix`, such as `${execId}:`. */
  function removeMissingModelsByPrefix(
    rootGraphId: RootGraphId,
    prefix: string
  ) {
    retainCandidates(
      rootGraphId,
      (m) => m.nodeId == null || !String(m.nodeId).startsWith(prefix)
    )
  }

  function removeMissingModelsBySourceScope(
    rootGraphId: RootGraphId,
    executionId: string
  ) {
    const prefix = `${executionId}:`
    retainCandidates(rootGraphId, (candidate) => {
      const source =
        candidate.sourceExecutionId == null
          ? undefined
          : String(candidate.sourceExecutionId)
      return !(source === executionId || source?.startsWith(prefix))
    })
  }

  function addMissingModels(
    rootGraphId: RootGraphId,
    models: MissingModelCandidate[]
  ) {
    if (!models.length) return
    const existing = candidatesByRoot.value.get(rootGraphId) ?? []
    const existingKeys = new Set(
      existing.map((m) => `${String(m.nodeId)}::${m.widgetName}::${m.name}`)
    )
    const newModels = models.filter(
      (m) =>
        !existingKeys.has(`${String(m.nodeId)}::${m.widgetName}::${m.name}`)
    )
    if (!newModels.length) return
    writeCandidates(rootGraphId, [...existing, ...newModels])
  }

  function isWidgetMissingModel(
    rootGraphId: RootGraphId,
    nodeId: string,
    widgetName: string
  ): boolean {
    return (
      visibleMissingModelCandidatesFor(rootGraphId)?.some(
        (m) => String(m.nodeId) === nodeId && m.widgetName === widgetName
      ) ?? false
    )
  }

  function setFolderPaths(paths: Record<string, string[]>) {
    folderPaths.value = paths
  }

  function setFileSize(url: string, size: number) {
    fileSizes.value[url] = size
  }

  function setGatedRepoUrl(url: string, repoUrl: string) {
    gatedRepoUrls.value[url] = repoUrl
  }

  function clearMissingModels(rootGraphId: RootGraphId) {
    abortVerification(rootGraphId)
    candidatesByRoot.value.delete(rootGraphId)
    modelExpandState.value = {}
    selectedLibraryModel.value = {}
    importTaskIds.value = {}
    folderPaths.value = {}
    fileSizes.value = {}
    gatedRepoUrls.value = {}
  }

  function isAbortError(error: unknown) {
    return error instanceof Error && error.name === 'AbortError'
  }

  async function refreshMissingModels(options: { reloadDefs?: boolean } = {}) {
    if (isRefreshingMissingModels.value) return

    isRefreshingMissingModels.value = true
    try {
      const { surfaced } = await useApp().refreshMissingModels({
        silent: true,
        reloadDefs: options.reloadDefs
      })
      const release = () => {
        isRefreshingMissingModels.value = false
      }
      void surfaced.then(release, release)
    } catch (error) {
      isRefreshingMissingModels.value = false
      if (isAbortError(error)) return

      console.error('Failed to refresh missing models:', error)
      useToast().error(t('g.error'), {
        description: t('rightSidePanel.missingModels.refreshFailed')
      })
    }
  }

  return {
    missingModelCandidatesFor,
    visibleMissingModelCandidatesFor,
    isRefreshingMissingModels,
    isScanningMissingModels,
    hasMissingModels,
    missingModelCount,
    missingModelNodeIds,
    missingModelAncestorExecutionIds,

    setMissingModels,
    addMissingModels,
    removeMissingModelByNameOnNodes,
    removeMissingModelByWidget,
    removeMissingModelsByNodeId,
    removeMissingModelsByPrefix,
    removeMissingModelsBySourceScope,
    clearMissingModels,
    refreshMissingModels,
    createVerificationAbortController,
    abortVerification,
    endScan,
    untilScanEnds,
    whileWorkflowLoads,

    isWidgetMissingModel,

    modelExpandState,
    selectedLibraryModel,
    importTaskIds,
    folderPaths,
    fileSizes,
    gatedRepoUrls,

    setFolderPaths,
    setFileSize,
    setGatedRepoUrl
  }
})
