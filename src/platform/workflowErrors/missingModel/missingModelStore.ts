import { until } from '@vueuse/core'
import { defineStore } from 'pinia'
import { ref } from 'vue'

import { t } from '@/i18n'
import { useApp } from '@/scripts/appInstance'
import { isMissingWarningVisible } from '@/platform/settings/missingWarningVisibility'
import { useToast } from '@/components/ui/toast/toastStore'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'
import { useRootGraphCandidates } from '@/platform/workflowErrors/rootGraphCandidates'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'

/**
 * Missing model error state and interaction state.
 * Separated from executionErrorStore to keep domain boundaries clean.
 * The executionErrorStore composes from this store for aggregate error flags.
 */
export const useMissingModelStore = defineStore('missingModel', () => {
  const candidates = useRootGraphCandidates<MissingModelCandidate>({
    onRemoved: clearInteractionStateOfUnlisted,
  })
  const isRefreshingMissingModels = ref(false)
  const workflowLoadsInProgress = ref(0)

  function isScanningMissingModels(rootGraphId: RootGraphId): boolean {
    return (
      workflowLoadsInProgress.value > 0 || candidates.isVerifying(rootGraphId)
    )
  }

  /** Candidates to display; `null` while the missing models warning is off. */
  function visibleMissingModelCandidatesFor(
    rootGraphId: RootGraphId,
  ): MissingModelCandidate[] | null {
    return isMissingWarningVisible('models')
      ? candidates.candidatesFor(rootGraphId)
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

  const modelExpandState = ref<Record<string, boolean>>({})
  const selectedLibraryModel = ref<Record<string, string>>({})
  const importTaskIds = ref<Record<string, string>>({})
  const folderPaths = ref<Record<string, string[]>>({})
  const fileSizes = ref<Record<string, number>>({})
  const gatedRepoUrls = ref<Record<string, string>>({})

  async function untilScanEnds(rootGraphId: RootGraphId) {
    await until(() => isScanningMissingModels(rootGraphId)).toBe(false)
  }

  async function whileWorkflowLoads<T>(load: () => Promise<T>): Promise<T> {
    workflowLoadsInProgress.value++
    try {
      return await load()
    } finally {
      workflowLoadsInProgress.value--
    }
  }

  function clearInteractionStateOfUnlisted(removed: MissingModelCandidate[]) {
    for (const { name } of removed) {
      if (candidates.hasCandidateAnywhere((m) => m.name === name)) continue
      delete modelExpandState.value[name]
      delete selectedLibraryModel.value[name]
      delete importTaskIds.value[name]
    }
  }

  function removeMissingModelByNameOnNodes(
    rootGraphId: RootGraphId,
    modelName: string,
    nodeIds: Set<string>,
  ) {
    candidates.retainCandidates(
      rootGraphId,
      (m) =>
        m.name !== modelName ||
        m.nodeId == null ||
        !nodeIds.has(String(m.nodeId)),
    )
  }

  function removeMissingModelsBySourceScope(
    rootGraphId: RootGraphId,
    executionId: string,
  ) {
    const prefix = `${executionId}:`
    candidates.retainCandidates(rootGraphId, (candidate) => {
      const source =
        candidate.sourceExecutionId == null
          ? undefined
          : String(candidate.sourceExecutionId)
      return !(source === executionId || source?.startsWith(prefix))
    })
  }

  function isWidgetMissingModel(
    rootGraphId: RootGraphId,
    nodeId: string,
    widgetName: string,
  ): boolean {
    return (
      isMissingWarningVisible('models') &&
      candidates.candidatesOnWidget(rootGraphId, nodeId, widgetName).length > 0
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

  function isAbortError(error: unknown) {
    return error instanceof Error && error.name === 'AbortError'
  }

  async function refreshMissingModels(options: { reloadDefs?: boolean } = {}) {
    if (isRefreshingMissingModels.value) return

    isRefreshingMissingModels.value = true
    try {
      const { surfaced } = await useApp().refreshMissingModels({
        silent: true,
        reloadDefs: options.reloadDefs,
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
        description: t('rightSidePanel.missingModels.refreshFailed'),
      })
    }
  }

  return {
    missingModelCandidatesFor: candidates.candidatesFor,
    visibleMissingModelCandidatesFor,
    isRefreshingMissingModels,
    isScanningMissingModels,
    hasMissingModels,
    missingModelCount,
    missingModelNodeIds,

    setMissingModels: candidates.setCandidates,
    addMissingModels: candidates.addCandidates,
    removeMissingModelByNameOnNodes,
    removeMissingModelByWidget: candidates.removeCandidatesByWidget,
    removeMissingModelsByNodeId: candidates.removeCandidatesByNodeId,
    removeMissingModelsInContainer: candidates.removeCandidatesInContainer,
    removeMissingModelsBySourceScope,
    clearMissingModels: candidates.clear,
    refreshMissingModels,
    restartVerification: candidates.restartVerification,
    endVerification: candidates.endVerification,
    abortVerification: candidates.abortVerification,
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
    setGatedRepoUrl,
  }
})
