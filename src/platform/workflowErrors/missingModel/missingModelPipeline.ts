import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { ModelFile } from '@comfyorg/graph-model/workflowSchema'
import type { LGraph } from '@comfyorg/litegraph/litegraph'
import {
  getNodeByExecutionId,
  isCandidateScopeActive,
  isMissingCandidateActive,
} from '@comfyorg/litegraph/utils/graphTraversalUtil'
import type { AutomaticModelReplacement } from '@comfyorg/settings-core/types'
import { reportError } from '@comfyorg/telemetry/reportError'

import { useToast } from '@/components/ui/toast/toastStore'
import { st } from '@/i18n'
import { assetService } from '@/platform/assets/services/assetService'
import { isCloud } from '@/platform/distribution/types'
import { updatePendingWarnings } from '@/platform/workflow/core/utils/pendingWarnings'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { findWorkflowOwningRootGraph } from '@/platform/workflow/management/workflowOwningRootGraph'
import { commitRewrittenValues } from '@/platform/workflowErrors/missingModel/commitRewrittenValues'
import {
  enrichWithEmbeddedMetadata,
  hasPendingVerification,
  scanAllModelCandidates,
  verifyAssetSupportedCandidates,
} from '@/platform/workflowErrors/missingModel/missingModelScan'
import type { MissingModelWorkflowData } from '@/platform/workflowErrors/missingModel/missingModelScan'
import type { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { cloudReleaseModelOptions } from '@/platform/workflowErrors/missingModel/releaseModelOptions'
import type {
  MissingModelCandidate,
  MissingModelPipelineResult,
} from '@/platform/workflowErrors/missingModel/types'
import type { MissingNodeType } from '@/platform/workflowErrors/nodeReplacement/types'
import { api } from '@/scripts/api'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useModelToNodeStore } from '@/stores/modelToNodeStore'

function endOnAbort(work: Promise<void>, signal: AbortSignal): Promise<void> {
  const aborted = new Promise<void>((resolve) => {
    if (signal.aborted) resolve()
    else signal.addEventListener('abort', () => resolve(), { once: true })
  })
  return Promise.race([work, aborted])
}

type MissingModelPipelineStore = Pick<
  ReturnType<typeof useMissingModelStore>,
  | 'missingModelCandidatesFor'
  | 'restartVerification'
  | 'endVerification'
  | 'untilScanEnds'
  | 'setFolderPaths'
  | 'setFileSize'
  | 'setGatedRepoUrl'
>

interface RunMissingModelPipelineOptions {
  graph: LGraph
  graphData: MissingModelWorkflowData
  missingModelStore: MissingModelPipelineStore
  missingNodeTypes?: MissingNodeType[]
  onVerified?: (candidates: MissingModelCandidate[]) => void
  silent?: boolean
  replacementMode?: AutomaticModelReplacement
}

interface RefreshMissingModelPipelineOptions {
  resolveGraph: () => LGraph
  reloadNodeDefs?: () => Promise<void>
  missingModelStore: MissingModelPipelineStore
  silent?: boolean
}

type MissingModelCandidateWithDownloadMetadata = MissingModelCandidate & {
  url: string
  directory: string
}

function cacheModelCandidates(
  wf: Pick<ComfyWorkflow, 'pendingWarnings'> | null | undefined,
  confirmed: MissingModelCandidate[],
) {
  if (!wf) return
  updatePendingWarnings(wf, {
    missingModelCandidates: confirmed,
  })
}

function clearMissingModels(
  rootGraphId: RootGraphId,
  wf: Pick<ComfyWorkflow, 'pendingWarnings'> | null | undefined,
  silent: boolean,
) {
  useExecutionErrorStore().surfaceMissingModels(rootGraphId, [], { silent })
  cacheModelCandidates(wf, [])
}

function hasDownloadMetadata(
  candidate: MissingModelCandidate,
): candidate is MissingModelCandidateWithDownloadMetadata {
  return !!candidate.url && !!candidate.directory
}

function toModelFile(candidate: MissingModelCandidateWithDownloadMetadata) {
  return {
    name: candidate.name,
    url: candidate.url,
    directory: candidate.directory,
    hash: candidate.hash,
    hash_type: candidate.hashType,
  }
}

function getCurrentMissingModelMetadata(
  missingModelStore: MissingModelPipelineStore,
  rootGraphId: RootGraphId,
): ModelFile[] {
  return (
    missingModelStore
      .missingModelCandidatesFor(rootGraphId)
      ?.filter(hasDownloadMetadata)
      .map(toModelFile) ?? []
  )
}

export async function runMissingModelPipeline(
  options: RunMissingModelPipelineOptions,
): Promise<MissingModelPipelineResult> {
  const { missingModelStore, graph } = options
  const rootGraphId = toRootGraphId(graph.id)
  const controller = missingModelStore.restartVerification(rootGraphId)
  const run = scanAndVerify(controller, options)
  const endVerification = () =>
    missingModelStore.endVerification(rootGraphId, controller)
  void run
    .then(({ surfaced }) => surfaced)
    .then(endVerification, endVerification)
  return run
}

async function scanAndVerify(
  controller: AbortController,
  {
    graph,
    graphData,
    missingModelStore,
    missingNodeTypes,
    silent = false,
    onVerified,
    replacementMode,
  }: RunMissingModelPipelineOptions,
): Promise<MissingModelPipelineResult> {
  const getDirectory = (nodeType: string) =>
    useModelToNodeStore().getCategoryForNodeType(nodeType)
  const isAssetBrowserWidget = assetService.shouldUseWidgetAssetPicker

  const candidates = scanAllModelCandidates(
    graph,
    isAssetBrowserWidget,
    getDirectory,
    cloudReleaseModelOptions(),
    replacementMode,
  )

  const enrichedAll = enrichWithEmbeddedMetadata(candidates, graphData)

  const enrichedCandidates = enrichedAll.filter((c) =>
    isCandidateScopeActive(graph, c),
  )

  const confirmedCandidates = enrichedCandidates.filter(
    (c) => c.isMissing === true,
  )
  const hasDeferredCandidates = enrichedCandidates.some(hasPendingVerification)
  const downloadableCandidates = confirmedCandidates.filter(hasDownloadMetadata)

  const missingModels: ModelFile[] = downloadableCandidates.map(toModelFile)

  const rootGraphId = toRootGraphId(graph.id)
  const activeWf = findWorkflowOwningRootGraph(rootGraphId)
  const committed = new Set<MissingModelCandidate>()
  const commitRewrites = () => {
    const uncommitted = enrichedAll.filter(
      (c) => c.rewrittenFrom !== undefined && !committed.has(c),
    )
    if (!uncommitted.length) return
    for (const c of uncommitted) committed.add(c)
    commitRewrittenValues(activeWf, uncommitted)
  }
  commitRewrites()
  updatePendingWarnings(activeWf, {
    ...(missingNodeTypes ? { missingNodeTypes } : {}),
    missingModelCandidates: confirmedCandidates,
  })

  if (!enrichedCandidates.length) {
    clearMissingModels(rootGraphId, activeWf, silent)
    onVerified?.([])
    return { missingModels, confirmedCandidates, surfaced: Promise.resolve() }
  }

  const isStillSelected = (candidate: MissingModelCandidate) => {
    if (candidate.nodeId == null) return true
    const node = getNodeByExecutionId(graph, String(candidate.nodeId))
    const widget = node?.widgets?.find((w) => w.name === candidate.widgetName)
    return widget?.value === candidate.name
  }
  const surfaceActiveCandidates = () => {
    const confirmed = enrichedCandidates.filter(
      (c) => isMissingCandidateActive(graph, c) && isStillSelected(c),
    )
    commitRewrites()
    useExecutionErrorStore().surfaceMissingModels(rootGraphId, confirmed, {
      silent,
    })
    cacheModelCandidates(activeWf, confirmed)
    onVerified?.(
      enrichedCandidates.filter(
        (c) => isCandidateScopeActive(graph, c) && isStillSelected(c),
      ),
    )
  }
  const reportVerificationFailure = (err: unknown) => {
    if (controller.signal.aborted) return
    console.warn(
      '[Missing Model Pipeline] Missing model verification failed:',
      err,
    )
    reportError(err, {
      surface: 'assets',
      errorType: 'missing_model_verification_failed',
    })
    useToast().warning(
      st(
        'toastMessages.missingModelVerificationFailed',
        'Failed to verify missing models. Some models may not be shown in the Issues tab.',
      ),
      { duration: 5000 },
    )
  }

  if (isCloud) {
    const surfaced = verifyAssetSupportedCandidates(
      enrichedCandidates,
      controller.signal,
      commitRewrites,
    )
      .then(() => {
        if (controller.signal.aborted) return
        surfaceActiveCandidates()
      })
      .catch(reportVerificationFailure)
    return {
      missingModels,
      confirmedCandidates,
      surfaced: endOnAbort(surfaced, controller.signal),
    }
  }

  if (!confirmedCandidates.length && !hasDeferredCandidates) {
    surfaceActiveCandidates()
    return { missingModels, confirmedCandidates, surfaced: Promise.resolve() }
  }

  const verification = hasDeferredCandidates
    ? verifyAssetSupportedCandidates(
        enrichedCandidates,
        controller.signal,
        commitRewrites,
      )
    : Promise.resolve()
  const surfaced = verification
    .then(async () => {
      if (controller.signal.aborted) return
      commitRewrites()
      const hasActiveMissing = enrichedCandidates.some((c) =>
        isMissingCandidateActive(graph, c),
      )
      if (!hasActiveMissing) {
        surfaceActiveCandidates()
        return
      }
      const verifiedDownloadableCandidates = enrichedCandidates
        .filter((c) => c.isMissing === true)
        .filter(hasDownloadMetadata)
      const missingModelMetadata =
        import('@/platform/workflowErrors/missingModel/missingModelMetadata')
      void Promise.allSettled(
        verifiedDownloadableCandidates.map(async (c) => {
          const { fetchAndStoreModelMetadata } = await missingModelMetadata
          await fetchAndStoreModelMetadata(
            c.url,
            missingModelStore,
            controller.signal,
          )
        }),
      )
      await api
        .getFolderPaths({ signal: controller.signal })
        .then((paths) => {
          if (controller.signal.aborted) return
          missingModelStore.setFolderPaths(paths)
        })
        .catch((err) => {
          if (controller.signal.aborted) return
          console.warn(
            '[Missing Model Pipeline] Failed to fetch folder paths:',
            err,
          )
        })
        .finally(() => {
          if (controller.signal.aborted) return
          surfaceActiveCandidates()
        })
    })
    .catch(reportVerificationFailure)

  return {
    missingModels,
    confirmedCandidates,
    surfaced: endOnAbort(surfaced, controller.signal),
  }
}

export async function refreshMissingModelPipeline({
  resolveGraph,
  reloadNodeDefs,
  missingModelStore,
  silent = true,
}: RefreshMissingModelPipelineOptions): Promise<MissingModelPipelineResult> {
  await reloadNodeDefs?.()
  await missingModelStore.untilScanEnds(toRootGraphId(resolveGraph().id))
  const scannedGraph = resolveGraph()
  const rootGraphId = toRootGraphId(scannedGraph.id)
  const graphData: MissingModelWorkflowData = scannedGraph.serialize()
  const activeWorkflowState =
    findWorkflowOwningRootGraph(rootGraphId)?.activeState
  const currentModelMetadata = getCurrentMissingModelMetadata(
    missingModelStore,
    rootGraphId,
  )
  const models = activeWorkflowState?.models?.length
    ? activeWorkflowState.models
    : currentModelMetadata

  return runMissingModelPipeline({
    graph: scannedGraph,
    graphData: models.length ? { ...graphData, models } : graphData,
    missingModelStore,
    silent,
  })
}
