import type { ExecutionErrorWsMessage } from '@comfyorg/api-client/executionTypes'
import type { NodeError, PromptError } from '@comfyorg/api-client/types'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { tryNormalizeNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { omit } from 'es-toolkit'
import { defineStore } from 'pinia'
import type { EffectScope } from 'vue'
import { computed, effectScope, onScopeDispose, ref, toRaw, watch } from 'vue'

import { useNodeErrorFlagSync } from '@/composables/graph/useNodeErrorFlagSync'
import { isGraphLoading } from '@/core/graph/graphLoadState'
import { onRootGraphReleased } from '@/core/graph/rootGraphRelease'
import { liftNodeErrorsToBoundary } from '@/core/graph/subgraph/liftNodeErrorsToBoundary'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import {
  ancestorsOf,
  createGraphDiagnostics,
} from '@/platform/execution/diagnostics/graphDiagnostics'
import type { GraphDiagnostics } from '@/platform/execution/diagnostics/graphDiagnostics'
import {
  slotClearTargets,
  targetsBackInRange,
  withoutSimpleErrors,
} from '@/platform/execution/diagnostics/nodeErrorClearing'
import { findLiveRootGraph } from '@/platform/workflow/management/workflowOwningRootGraph'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import type { MissingMediaCandidate } from '@/platform/workflowErrors/missingMedia/types'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { isMissingNodePromptError } from '@/utils/executionErrorUtil'
import type { NodeValidationError } from '@/utils/executionErrorUtil'
import { classifyValidationErrorAbsorption } from '@/utils/missingResourceAbsorption'
import type { MissingResourceAbsorption } from '@/utils/missingResourceAbsorption'

interface ValidationErrorSurface {
  executionId: NodeExecutionId
  error: NodeValidationError
}

interface MissingResourceCandidates {
  models?: MissingModelCandidate[] | null
  media?: MissingMediaCandidate[] | null
}

interface RunErrorState {
  absorbedValidationErrors: WeakMap<
    NodeValidationError,
    MissingResourceAbsorption
  >
  nodeErrors: Record<string, NodeError> | null
  nodeErrorsJobId: string | null
  executionError: ExecutionErrorWsMessage | null
  promptError: PromptError | null
  nodeWarningsJobId: string | null
  promptErrorRecordedAt: number | null
}

interface GraphEffects {
  scope: EffectScope
  diagnostics: GraphDiagnostics
}

interface WidgetRelatedErrorsClear {
  rootGraph: LGraph
  executionId: NodeExecutionId
  errorInputName: string
  widgetName: string
  newValue: unknown
  bounds?: { min?: number; max?: number }
}

function withUnverifiedAsMissing<T extends { isMissing?: boolean }>(
  candidates: T[] | null | undefined,
): T[] | null {
  return (
    candidates?.map((candidate) =>
      candidate.isMissing === undefined
        ? { ...candidate, isMissing: true }
        : candidate,
    ) ?? null
  )
}

export const useExecutionErrorStore = defineStore('executionError', () => {
  const missingModelStore = useMissingModelStore()
  const missingNodesStore = useMissingNodesErrorStore()
  const missingMediaStore = useMissingMediaStore()
  const errorOverlayStore = useErrorOverlayStore()

  const runErrorsByRoot = ref(new Map<RootGraphId, RunErrorState>())
  const nodeWarningsByJob = ref(new Map<string, Record<string, string[]>>())
  const graphEffects = new WeakMap<LGraph, GraphEffects>()
  const flagSyncedGraphs = new Set<LGraph>()

  function runErrorsFor(rootGraphId: RootGraphId): RunErrorState | undefined {
    return runErrorsByRoot.value.get(rootGraphId)
  }

  function nodeErrorsFor(
    rootGraphId: RootGraphId,
  ): Record<string, NodeError> | null {
    return runErrorsFor(rootGraphId)?.nodeErrors ?? null
  }

  function executionErrorFor(
    rootGraphId: RootGraphId,
  ): ExecutionErrorWsMessage | null {
    return runErrorsFor(rootGraphId)?.executionError ?? null
  }

  function promptErrorFor(rootGraphId: RootGraphId): PromptError | null {
    return runErrorsFor(rootGraphId)?.promptError ?? null
  }

  function nodeWarningsFor(
    rootGraphId: RootGraphId,
  ): Record<string, string[]> | null {
    const jobId = runErrorsFor(rootGraphId)?.nodeWarningsJobId
    return (jobId && nodeWarningsByJob.value.get(jobId)) || null
  }

  function updateRunErrors(
    rootGraphId: RootGraphId,
    patch: Partial<RunErrorState>,
  ) {
    const next: RunErrorState = {
      absorbedValidationErrors: new WeakMap(),
      nodeErrors: null,
      nodeErrorsJobId: null,
      executionError: null,
      promptError: null,
      nodeWarningsJobId: null,
      promptErrorRecordedAt: null,
      ...runErrorsByRoot.value.get(rootGraphId),
      ...patch,
    }

    if (
      !next.nodeErrors &&
      !next.executionError &&
      !next.promptError &&
      !next.nodeWarningsJobId
    ) {
      runErrorsByRoot.value.delete(rootGraphId)
    } else {
      runErrorsByRoot.value.set(rootGraphId, next)
    }
  }

  function stopGraphEffects(graph: LGraph) {
    graphEffects.get(graph)?.scope.stop()
    graphEffects.delete(graph)
    flagSyncedGraphs.delete(graph)
  }

  const stopReleaseListener = onRootGraphReleased((rootGraphId) => {
    clearRunErrors(rootGraphId)
    for (const graph of flagSyncedGraphs) {
      if (graph.id === rootGraphId) stopGraphEffects(graph)
    }
  })

  onScopeDispose(() => {
    stopReleaseListener()
    for (const graph of flagSyncedGraphs) stopGraphEffects(graph)
  })

  const pendingAddedNodeScans = new WeakMap<
    LGraph,
    Map<NodeExecutionId, number>
  >()
  const pendingAddedNodeScanRevision = ref(0)
  const validationErrorSurfaces = new WeakMap<
    NodeValidationError,
    ValidationErrorSurface[]
  >()

  function getValidationErrorSurfaces(
    rootGraph: LGraph | undefined,
    rawNodeId: NodeExecutionId,
    nodeError: NodeError,
    error: NodeValidationError,
  ): ValidationErrorSurface[] {
    const rawErrorRecord = {
      [rawNodeId]: { ...nodeError, errors: [error] },
    }
    const surfacedErrorRecord = rootGraph
      ? liftNodeErrorsToBoundary(rootGraph, rawErrorRecord)
      : rawErrorRecord

    return Object.entries(surfacedErrorRecord).flatMap(
      ([surfaceNodeId, surfaceNodeError]) => {
        const executionId = tryNormalizeNodeExecutionId(surfaceNodeId)
        if (!executionId) return []
        return surfaceNodeError.errors.map((error) => ({ executionId, error }))
      },
    )
  }

  function captureValidationErrorSurfaces(
    rootGraph: LGraph,
    nodeErrors: Record<string, NodeError>,
  ): void {
    for (const [rawNodeId, nodeError] of Object.entries(nodeErrors)) {
      const executionId = tryNormalizeNodeExecutionId(rawNodeId)
      if (!executionId) continue
      for (const error of nodeError.errors) {
        validationErrorSurfaces.set(
          toRaw(error),
          getValidationErrorSurfaces(rootGraph, executionId, nodeError, error),
        )
      }
    }
  }

  function resolveValidationErrorSurfaces(
    rootGraph: LGraph | undefined,
    executionId: NodeExecutionId,
    nodeError: NodeError,
    error: NodeValidationError,
  ): ValidationErrorSurface[] {
    const rawError = toRaw(error)
    const cached = validationErrorSurfaces.get(rawError)
    if (cached) return cached

    const surfaces = getValidationErrorSurfaces(
      rootGraph,
      executionId,
      nodeError,
      error,
    )
    if (rootGraph) validationErrorSurfaces.set(rawError, surfaces)
    return surfaces
  }

  function beginAddedNodeErrorScan(
    rootGraph: LGraph,
    executionId: NodeExecutionId,
  ): () => void {
    const scansForGraph = pendingAddedNodeScans.get(rootGraph) ?? new Map()
    scansForGraph.set(executionId, (scansForGraph.get(executionId) ?? 0) + 1)
    pendingAddedNodeScans.set(rootGraph, scansForGraph)
    pendingAddedNodeScanRevision.value++

    let finished = false
    return () => {
      if (finished) return
      finished = true

      const remaining = (scansForGraph.get(executionId) ?? 1) - 1
      if (remaining > 0) scansForGraph.set(executionId, remaining)
      else scansForGraph.delete(executionId)
      pendingAddedNodeScanRevision.value++
    }
  }

  function hasPendingAddedNodeErrorScan(
    rootGraph: LGraph,
    executionId: NodeExecutionId,
  ): boolean {
    void pendingAddedNodeScanRevision.value
    return (pendingAddedNodeScans.get(rootGraph)?.get(executionId) ?? 0) > 0
  }

  function retireResolvedMissingNodePromptError(rootGraphId: RootGraphId) {
    if (isGraphLoading(findLiveRootGraph(rootGraphId))) return
    if (missingNodesStore.missingNodesErrorFor(rootGraphId)?.nodeTypes.length)
      return
    if (!isMissingNodePromptError(promptErrorFor(rootGraphId))) return
    updateRunErrors(rootGraphId, { promptError: null })
  }

  function classifyMissingResource(
    surfaces: ValidationErrorSurface[],
    { models, media }: MissingResourceCandidates,
  ): MissingResourceAbsorption | null {
    for (const { executionId, error } of surfaces) {
      const kind = classifyValidationErrorAbsorption(
        models ?? null,
        media ?? null,
        error,
        executionId,
      )
      if (kind) return kind
    }
    return null
  }

  function reconcileAbsorbedErrors(
    rootGraphId: RootGraphId,
    { models, media }: MissingResourceCandidates,
    previous?: MissingResourceCandidates,
  ) {
    const rootGraph = findLiveRootGraph(rootGraphId)
    if (isGraphLoading(rootGraph)) return
    const state = runErrorsFor(rootGraphId)
    if (!state?.nodeErrors) return
    const record = state.nodeErrors

    const current = { models, media }
    const possiblyMissing = {
      models: withUnverifiedAsMissing(models),
      media: withUnverifiedAsMissing(media),
    }
    const updated = filterNodeErrors(rootGraph, record, (surfaces, error) => {
      const rawError = toRaw(error)
      const kind = classifyMissingResource(surfaces, current)
      if (kind) {
        state.absorbedValidationErrors.set(rawError, kind)
        return true
      }
      const wasAbsorbed =
        state.absorbedValidationErrors.get(rawError) ??
        (previous ? classifyMissingResource(surfaces, previous) : null)
      if (!wasAbsorbed) return true
      const wasVerified =
        wasAbsorbed === 'missing_model'
          ? models !== undefined
          : media !== undefined
      return (
        !wasVerified ||
        classifyMissingResource(surfaces, possiblyMissing) !== null
      )
    })
    if (updated !== record)
      updateRunErrors(rootGraphId, { nodeErrors: updated })
  }

  function filterNodeErrors(
    rootGraph: LGraph | undefined,
    record: Record<string, NodeError>,
    keepAndRecord: (
      surfaces: ValidationErrorSurface[],
      error: NodeValidationError,
    ) => boolean,
  ): Record<string, NodeError> | null {
    let changed = false
    const updated: Record<string, NodeError> = {}
    for (const [rawNodeId, nodeError] of Object.entries(record)) {
      const executionId = tryNormalizeNodeExecutionId(rawNodeId)
      if (!executionId) {
        updated[rawNodeId] = nodeError
        continue
      }
      const remaining = nodeError.errors.filter((error) =>
        keepAndRecord(
          resolveValidationErrorSurfaces(
            rootGraph,
            executionId,
            nodeError,
            error,
          ),
          error,
        ),
      )
      if (remaining.length === nodeError.errors.length) {
        updated[rawNodeId] = nodeError
      } else {
        changed = true
        if (remaining.length > 0)
          updated[rawNodeId] = { ...nodeError, errors: remaining }
      }
    }
    if (!changed) return record
    return Object.keys(updated).length ? updated : null
  }

  function retireResolvedMissingResourceErrors(
    rootGraphId: RootGraphId,
    candidates: MissingResourceCandidates,
  ) {
    reconcileAbsorbedErrors(rootGraphId, candidates)
  }

  function currentResourceCandidates(
    rootGraphId: RootGraphId,
  ): MissingResourceCandidates {
    return {
      models: missingModelStore.missingModelCandidatesFor(rootGraphId),
      media: missingMediaStore.missingMediaCandidatesFor(rootGraphId),
    }
  }

  watch(
    () =>
      new Map(
        [...runErrorsByRoot.value]
          .filter(([, state]) => state.nodeErrors)
          .map(([rootGraphId]) => [
            rootGraphId,
            currentResourceCandidates(rootGraphId),
          ]),
      ),
    (next, previous) => {
      for (const [rootGraphId, candidates] of next) {
        const before = previous.get(rootGraphId)
        if (
          before?.models === candidates.models &&
          before?.media === candidates.media
        )
          continue
        reconcileAbsorbedErrors(rootGraphId, candidates, before)
      }
    },
  )

  /** Replaces the root graph's node errors; empty or null means the run produced none. */
  function recordNodeErrors(
    rootGraphId: RootGraphId,
    nodeErrors: Record<string, NodeError> | null,
    jobId: string | null = null,
  ) {
    const record =
      nodeErrors && Object.keys(nodeErrors).length > 0 ? nodeErrors : null
    updateRunErrors(rootGraphId, {
      nodeErrors: record,
      nodeErrorsJobId: record ? jobId : null,
      absorbedValidationErrors: new WeakMap(),
    })
    if (!record) return
    const rootGraph = findLiveRootGraph(rootGraphId)
    if (rootGraph) captureValidationErrorSurfaces(rootGraph, record)
    reconcileAbsorbedErrors(rootGraphId, currentResourceCandidates(rootGraphId))
  }

  /** Adds `nodeErrors` to the root graph's node errors, keeping the job they belong to. */
  function addNodeErrors(
    rootGraphId: RootGraphId,
    nodeErrors: Record<string, NodeError>,
  ) {
    const current = runErrorsFor(rootGraphId)
    recordNodeErrors(
      rootGraphId,
      { ...current?.nodeErrors, ...nodeErrors },
      current?.nodeErrorsJobId ?? null,
    )
  }

  /**
   * Records submission `jobId`'s node errors. An empty response keeps errors
   * already recorded for `jobId` and clears any other job's.
   */
  function recordSubmissionNodeErrors(
    rootGraphId: RootGraphId,
    nodeErrors: Record<string, NodeError> | null | undefined,
    jobId: string | undefined,
  ) {
    if (nodeErrors && Object.keys(nodeErrors).length > 0) {
      recordNodeErrors(rootGraphId, nodeErrors, jobId ?? null)
      return
    }
    const recordedJobId = runErrorsFor(rootGraphId)?.nodeErrorsJobId
    if (jobId === undefined || recordedJobId !== jobId) {
      recordNodeErrors(rootGraphId, null)
    }
  }

  /** Opens `rootGraphId`'s error overlay only while it is the root graph on the canvas. */
  function showErrorOverlayIfViewed(rootGraphId: RootGraphId) {
    if (useCanvasStore().rootGraphId === rootGraphId)
      errorOverlayStore.showErrorOverlayIfErrorsTabShown(rootGraphId)
  }

  const viewedDiagnostics = computed(() => {
    const { rootGraph } = useCanvasStore()
    return rootGraph ? diagnosticsFor(rootGraph) : null
  })

  /** Whether `rootGraphId`'s overlay was requested and it still has an issue beyond warnings. */
  function isErrorOverlayOpenFor(rootGraphId: RootGraphId | undefined) {
    return (
      rootGraphId !== undefined &&
      errorOverlayStore.isErrorOverlayOpenFor(rootGraphId) &&
      (!!executionErrorFor(rootGraphId) ||
        !!promptErrorFor(rootGraphId) ||
        nodeErrorsFor(rootGraphId) !== null ||
        missingNodesStore.hasMissingNodes(rootGraphId) ||
        missingModelStore.hasMissingModels(rootGraphId) ||
        missingMediaStore.hasMissingMedia(rootGraphId))
    )
  }

  function surfaceNodeErrors(
    rootGraphId: RootGraphId,
    nodeErrors: Record<string, NodeError>,
    jobId: string,
  ) {
    recordNodeErrors(rootGraphId, nodeErrors, jobId)
    if (nodeErrorsFor(rootGraphId)) showErrorOverlayIfViewed(rootGraphId)
  }

  function recordExecutionError(
    rootGraphId: RootGraphId,
    detail: ExecutionErrorWsMessage,
  ) {
    updateRunErrors(rootGraphId, { executionError: detail })
  }

  function recordPromptError(
    rootGraphId: RootGraphId,
    promptError: PromptError,
  ) {
    updateRunErrors(rootGraphId, { promptError, promptErrorRecordedAt: null })
  }

  /** Records a run the server refused at submission; runs queued before it don't clear it. */
  function recordSubmissionRefusal(
    rootGraphId: RootGraphId,
    promptError: PromptError,
  ) {
    updateRunErrors(rootGraphId, {
      promptError,
      promptErrorRecordedAt: performance.now(),
    })
  }

  /** Clears `rootGraphId`'s run errors; `keepNodeWarnings` leaves its last job's warnings shown. */
  function clearRunErrors(
    rootGraphId: RootGraphId,
    { keepNodeWarnings = false }: { keepNodeWarnings?: boolean } = {},
  ) {
    if (keepNodeWarnings)
      updateRunErrors(rootGraphId, {
        absorbedValidationErrors: new WeakMap(),
        nodeErrors: null,
        executionError: null,
        promptError: null,
        promptErrorRecordedAt: null,
      })
    else runErrorsByRoot.value.delete(rootGraphId)
    errorOverlayStore.dismissErrorOverlay(rootGraphId)
  }

  function recordNodeWarning(
    jobId: string,
    executionId: string,
    message: string,
  ) {
    const warnings = nodeWarningsByJob.value.get(jobId)
    nodeWarningsByJob.value.set(jobId, {
      ...warnings,
      [executionId]: [...(warnings?.[executionId] ?? []), message],
    })
  }

  function showNodeWarningsOfJob(rootGraphId: RootGraphId, jobId: string) {
    updateRunErrors(rootGraphId, { nodeWarningsJobId: jobId })
  }

  function removeNodeWarnings(rootGraphId: RootGraphId, executionId: string) {
    const jobId = runErrorsFor(rootGraphId)?.nodeWarningsJobId
    const warnings = jobId && nodeWarningsByJob.value.get(jobId)
    if (!warnings) return
    const removed = Object.keys(warnings).filter(
      (id) => id === executionId || id.startsWith(`${executionId}:`),
    )
    if (!removed.length) return
    const remaining = omit(warnings, removed)
    if (Object.keys(remaining).length > 0)
      nodeWarningsByJob.value.set(jobId, remaining)
    else nodeWarningsByJob.value.delete(jobId)
  }

  function pruneNodeWarnings(isLiveJob: (jobId: string) => boolean) {
    const shown = new Set(
      [...runErrorsByRoot.value.values()].map(
        (state) => state.nodeWarningsJobId,
      ),
    )
    for (const jobId of nodeWarningsByJob.value.keys()) {
      if (!shown.has(jobId) && !isLiveJob(jobId))
        nodeWarningsByJob.value.delete(jobId)
    }
  }

  function promptErrorOutlivesJob(
    rootGraphId: RootGraphId,
    jobSubmittedAt: number | undefined,
  ) {
    const recordedAt = runErrorsFor(rootGraphId)?.promptErrorRecordedAt
    return (
      jobSubmittedAt !== undefined &&
      recordedAt != null &&
      recordedAt > jobSubmittedAt
    )
  }

  /** Clears the errors a job's start makes obsolete; a prompt error recorded after the job was submitted outlives it. */
  function clearExecutionStartErrors(
    rootGraphId: RootGraphId,
    jobSubmittedAt?: number,
  ) {
    updateRunErrors(
      rootGraphId,
      promptErrorOutlivesJob(rootGraphId, jobSubmittedAt)
        ? { executionError: null }
        : { executionError: null, promptError: null },
    )
    if (!nodeErrorsFor(rootGraphId) && !promptErrorFor(rootGraphId))
      errorOverlayStore.dismissErrorOverlay(rootGraphId)
  }

  /** Clears the prompt error when a job ends, unless it was recorded after that job was submitted. */
  function clearPromptError(rootGraphId: RootGraphId, jobSubmittedAt?: number) {
    if (promptErrorOutlivesJob(rootGraphId, jobSubmittedAt)) return
    updateRunErrors(rootGraphId, { promptError: null })
  }

  function clearTargets(
    rootGraphId: RootGraphId,
    targets: { executionId: NodeExecutionId; slotName?: string }[],
  ): void {
    const nodeErrors = nodeErrorsFor(rootGraphId)
    if (!nodeErrors) return
    const updated = withoutSimpleErrors(nodeErrors, targets)
    if (updated !== nodeErrors)
      updateRunErrors(rootGraphId, { nodeErrors: updated })
  }

  /**
   * Removes a node's errors in `rootGraph` if they are all simple,
   * auto-resolvable types. With `slotName`, only that slot's errors are
   * checked and boundary-lifted errors are cleared at their interior source.
   */
  function clearSimpleNodeErrors(
    rootGraph: LGraph,
    executionId: NodeExecutionId,
    slotName?: string,
  ): void {
    clearTargets(
      toRootGraphId(rootGraph.id),
      slotName === undefined
        ? [{ executionId }]
        : slotClearTargets(
            rootGraph,
            diagnosticsFor(rootGraph).surfacedNodeErrors,
            executionId,
            slotName,
          ),
    )
  }

  function clearSlotErrorsWithRangeCheck(
    rootGraph: LGraph,
    executionId: NodeExecutionId,
    widgetName: string,
    newValue: unknown,
    options?: { min?: number; max?: number },
  ): void {
    const rootGraphId = toRootGraphId(rootGraph.id)
    const nodeErrors = nodeErrorsFor(rootGraphId)
    if (!nodeErrors) return

    const targets = slotClearTargets(
      rootGraph,
      diagnosticsFor(rootGraph).surfacedNodeErrors,
      executionId,
      widgetName,
    )
    clearTargets(
      rootGraphId,
      targetsBackInRange(nodeErrors, targets, newValue, options),
    )
  }

  function clearWidgetRelatedErrors({
    rootGraph,
    executionId,
    errorInputName,
    widgetName,
    newValue,
    bounds,
  }: WidgetRelatedErrorsClear): void {
    const rootGraphId = toRootGraphId(rootGraph.id)
    clearSlotErrorsWithRangeCheck(
      rootGraph,
      executionId,
      errorInputName,
      newValue,
      bounds,
    )
    missingModelStore.removeMissingModelByWidget(
      rootGraphId,
      executionId,
      widgetName,
    )
    missingMediaStore.removeMissingMediaByWidget(
      rootGraphId,
      executionId,
      widgetName,
    )
  }

  function surfaceMissingModels(
    rootGraphId: RootGraphId,
    models: MissingModelCandidate[],
    options?: { silent?: boolean },
  ) {
    if (options?.silent && !isErrorOverlayOpenFor(rootGraphId))
      errorOverlayStore.dismissErrorOverlay(rootGraphId)
    missingModelStore.setMissingModels(rootGraphId, models)
    if (!options?.silent && missingModelStore.hasMissingModels(rootGraphId))
      showErrorOverlayIfViewed(rootGraphId)
  }

  function surfaceMissingMedia(
    rootGraphId: RootGraphId,
    media: MissingMediaCandidate[],
    options?: { silent?: boolean },
  ) {
    if (options?.silent && !isErrorOverlayOpenFor(rootGraphId))
      errorOverlayStore.dismissErrorOverlay(rootGraphId)
    missingMediaStore.setMissingMedia(rootGraphId, media)
    if (!options?.silent && missingMediaStore.hasMissingMedia(rootGraphId))
      showErrorOverlayIfViewed(rootGraphId)
  }

  function graphEffectsOf(graph: LGraph): GraphEffects {
    const existing = graphEffects.get(graph)
    if (existing) return existing
    const scope = effectScope(true)
    const diagnostics = scope.run(() => {
      const projected = createGraphDiagnostics(graph, {
        nodeErrorsFor,
        executionErrorFor,
        promptErrorFor,
        nodeWarningsFor,
      })
      return projected
    })!
    const entry = { scope, diagnostics }
    graphEffects.set(graph, entry)
    return entry
  }

  /** The shared read-only diagnostics of `rootGraph`, held only as long as that graph is. */
  function diagnosticsFor(rootGraph: LGraph): GraphDiagnostics {
    return graphEffectsOf(toRaw(rootGraph)).diagnostics
  }

  /** Keeps `rootGraph`'s legacy `has_errors` flags in step with its diagnostics until it is released. */
  function syncLegacyErrorFlags(rootGraph: LGraph): void {
    const graph = toRaw(rootGraph)
    if (flagSyncedGraphs.has(graph)) return
    const { scope, diagnostics } = graphEffectsOf(graph)
    flagSyncedGraphs.add(graph)
    scope.run(() =>
      useNodeErrorFlagSync(graph, () => {
        const rootGraphId = diagnostics.rootGraphId
        return {
          nodeErrors: diagnostics.surfacedNodeErrors,
          missingModelExecutionIds: ancestorsOf(
            missingModelStore.missingModelNodeIds(rootGraphId),
          ),
          missingMediaExecutionIds: ancestorsOf(
            missingMediaStore.missingMediaNodeIds(rootGraphId),
          ),
          missingNodeExecutionIds: ancestorsOf(
            missingNodesStore.missingNodeExecutionIds(rootGraphId),
          ),
        }
      }),
    )
  }

  return {
    nodeErrorsFor,
    executionErrorFor,
    promptErrorFor,
    nodeWarningsFor,
    diagnosticsFor,
    viewedDiagnostics,
    isErrorOverlayOpenFor,
    syncLegacyErrorFlags,

    recordNodeErrors,
    addNodeErrors,
    recordSubmissionNodeErrors,
    surfaceNodeErrors,
    showErrorOverlayIfViewed,
    recordExecutionError,
    recordPromptError,
    recordNodeWarning,
    showNodeWarningsOfJob,
    pruneNodeWarnings,
    recordSubmissionRefusal,

    clearRunErrors,
    clearExecutionStartErrors,
    clearPromptError,
    removeNodeWarnings,
    retireResolvedMissingNodePromptError,
    retireResolvedMissingResourceErrors,

    beginAddedNodeErrorScan,
    hasPendingAddedNodeErrorScan,

    clearSimpleNodeErrors,
    clearWidgetRelatedErrors,

    surfaceMissingModels,
    surfaceMissingMedia,
  }
})
