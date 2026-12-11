import { defineStore } from 'pinia'
import type { EffectScope } from 'vue'
import { computed, effectScope, onScopeDispose, ref, toRaw, watch } from 'vue'

import { classifyPanelErrors } from '@/utils/errorSeverityClassification'
import { classifyValidationErrorAbsorption } from '@/utils/missingResourceAbsorption'
import type { MissingResourceAbsorption } from '@/utils/missingResourceAbsorption'

import { useNodeErrorFlagSync } from '@/composables/graph/useNodeErrorFlagSync'
import {
  getLiftedErrorSource,
  liftNodeErrorsToBoundary,
  resolveLiftChain
} from '@/core/graph/subgraph/liftNodeErrorsToBoundary'
import { isGraphLoading } from '@/core/graph/graphLoadState'
import { onRootGraphReleased } from '@/core/graph/rootGraphRelease'
import type { LGraphNode, LGraph } from '@/lib/litegraph/src/litegraph'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'
import type { MissingMediaCandidate } from '@/platform/workflowErrors/missingMedia/types'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { findLiveRootGraph } from '@/platform/workflow/management/workflowOwningRootGraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useDialogService } from '@/services/dialogService'
import type { ExecutionErrorWsMessage } from '@comfyorg/api-client/executionTypes'
import type { NodeError, PromptError } from '@comfyorg/api-client/types'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type {
  OwningGraphId,
  RootGraphId
} from '@comfyorg/graph-model/graphScopeId'
import {
  getAncestorExecutionIds,
  tryNormalizeNodeExecutionId
} from '@comfyorg/graph-model/nodeIdentification'
import type {
  NodeExecutionId,
  NodeLocatorId
} from '@comfyorg/graph-model/nodeIdentification'
import {
  executionIdToNodeLocatorId,
  getExecutionIdByNode,
  getNodeByExecutionId
} from '@/utils/graphTraversalUtil'
import {
  SIMPLE_ERROR_TYPES,
  errorsForSlot,
  getInputConfigBounds,
  hasErrorForSlot,
  isMissingNodePromptError,
  isValueStillOutOfRange
} from '@/utils/executionErrorUtil'
import type { NodeValidationError } from '@/utils/executionErrorUtil'

interface SlotNodeErrorClearTarget {
  executionId: NodeExecutionId
  slotName: string
  useRecordedBounds?: boolean
}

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
  promptErrorRecordedAt: number | null
}

/** Read-only diagnostics of one live root graph, resolved against its current topology. */
export interface GraphDiagnostics {
  readonly rootGraphId: RootGraphId
  readonly nodeErrors: Record<string, NodeError> | null
  readonly surfacedNodeErrors: Record<string, NodeError> | null
  readonly errorClassification: ReturnType<typeof classifyPanelErrors>
  readonly blockingErrorNodeLocatorIds: ReadonlySet<NodeLocatorId>
  readonly allErrorExecutionIds: readonly string[]
  readonly executionErrorNodeLocatorId: NodeLocatorId | null
  readonly hasMissingError: boolean
  readonly hasAnyError: boolean
  getNodeErrors(nodeLocatorId: NodeLocatorId): NodeError | undefined
  slotHasError(nodeLocatorId: NodeLocatorId, slotName: string): boolean
  hasMissingModelOnNode(nodeLocatorId: NodeLocatorId): boolean
  hasMissingMediaOnNode(nodeLocatorId: NodeLocatorId): boolean
  isContainerWithInternalError(node: LGraphNode): boolean
  isContainerWithMissingResource(node: LGraphNode): boolean
  errorNodeIdsIn(owningGraphId: OwningGraphId): Set<string>
  missingResourceNodeIdsIn(owningGraphId: OwningGraphId): Set<string>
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
  candidates: T[] | null | undefined
): T[] | null {
  return (
    candidates?.map((candidate) =>
      candidate.isMissing === undefined
        ? { ...candidate, isMissing: true }
        : candidate
    ) ?? null
  )
}

function locatorIdsOf(
  rootGraph: LGraph,
  executionIds: Iterable<string>
): Set<NodeLocatorId> {
  const locators = new Set<NodeLocatorId>()
  for (const executionId of executionIds) {
    const locator = executionIdToNodeLocatorId(rootGraph, executionId)
    if (locator) locators.add(locator)
  }
  return locators
}

function nodeIdsOwnedBy(
  rootGraph: LGraph,
  owningGraphId: OwningGraphId,
  executionIds: Iterable<string>
): Set<string> {
  const ids = new Set<string>()
  for (const executionId of executionIds) {
    const node = getNodeByExecutionId(rootGraph, executionId)
    if (node?.graph?.id === owningGraphId) ids.add(String(node.id))
  }
  return ids
}

function containsNode(
  rootGraph: LGraph,
  executionIds: ReadonlySet<string>,
  node: LGraphNode
): boolean {
  if (!executionIds.size) return false
  const executionId = getExecutionIdByNode(rootGraph, node)
  return executionId !== null && executionIds.has(executionId)
}

function ancestorsOf(executionIds: Iterable<string>): Set<NodeExecutionId> {
  const ids = new Set<NodeExecutionId>()
  for (const executionId of executionIds) {
    for (const id of getAncestorExecutionIds(executionId)) ids.add(id)
  }
  return ids
}

export const useExecutionErrorStore = defineStore('executionError', () => {
  const missingModelStore = useMissingModelStore()
  const missingNodesStore = useMissingNodesErrorStore()
  const missingMediaStore = useMissingMediaStore()

  const runErrorsByRoot = ref(new Map<RootGraphId, RunErrorState>())
  const errorOverlayRootGraphId = ref<RootGraphId | null>(null)
  const graphEffects = new WeakMap<LGraph, GraphEffects>()
  const flagSyncedGraphs = new Set<LGraph>()

  function runErrorsFor(rootGraphId: RootGraphId): RunErrorState | undefined {
    return runErrorsByRoot.value.get(rootGraphId)
  }

  function nodeErrorsFor(
    rootGraphId: RootGraphId
  ): Record<string, NodeError> | null {
    return runErrorsFor(rootGraphId)?.nodeErrors ?? null
  }

  function executionErrorFor(
    rootGraphId: RootGraphId
  ): ExecutionErrorWsMessage | null {
    return runErrorsFor(rootGraphId)?.executionError ?? null
  }

  function promptErrorFor(rootGraphId: RootGraphId): PromptError | null {
    return runErrorsFor(rootGraphId)?.promptError ?? null
  }

  function updateRunErrors(
    rootGraphId: RootGraphId,
    patch: Partial<RunErrorState>
  ) {
    const next: RunErrorState = {
      absorbedValidationErrors: new WeakMap(),
      nodeErrors: null,
      nodeErrorsJobId: null,
      executionError: null,
      promptError: null,
      promptErrorRecordedAt: null,
      ...runErrorsByRoot.value.get(rootGraphId),
      ...patch
    }

    if (!next.nodeErrors && !next.executionError && !next.promptError) {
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
    error: NodeValidationError
  ): ValidationErrorSurface[] {
    const rawErrorRecord = {
      [rawNodeId]: { ...nodeError, errors: [error] }
    }
    const surfacedErrorRecord = rootGraph
      ? liftNodeErrorsToBoundary(rootGraph, rawErrorRecord)
      : rawErrorRecord

    return Object.entries(surfacedErrorRecord).flatMap(
      ([surfaceNodeId, surfaceNodeError]) => {
        const executionId = tryNormalizeNodeExecutionId(surfaceNodeId)
        if (!executionId) return []
        return surfaceNodeError.errors.map((error) => ({ executionId, error }))
      }
    )
  }

  function captureValidationErrorSurfaces(
    rootGraph: LGraph,
    nodeErrors: Record<string, NodeError>
  ): void {
    for (const [rawNodeId, nodeError] of Object.entries(nodeErrors)) {
      const executionId = tryNormalizeNodeExecutionId(rawNodeId)
      if (!executionId) continue
      for (const error of nodeError.errors) {
        validationErrorSurfaces.set(
          toRaw(error),
          getValidationErrorSurfaces(rootGraph, executionId, nodeError, error)
        )
      }
    }
  }

  function resolveValidationErrorSurfaces(
    rootGraph: LGraph | undefined,
    executionId: NodeExecutionId,
    nodeError: NodeError,
    error: NodeValidationError
  ): ValidationErrorSurface[] {
    const rawError = toRaw(error)
    const cached = validationErrorSurfaces.get(rawError)
    if (cached) return cached

    const surfaces = getValidationErrorSurfaces(
      rootGraph,
      executionId,
      nodeError,
      error
    )
    if (rootGraph) validationErrorSurfaces.set(rawError, surfaces)
    return surfaces
  }

  function beginAddedNodeErrorScan(
    rootGraph: LGraph,
    executionId: NodeExecutionId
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
    executionId: NodeExecutionId
  ): boolean {
    void pendingAddedNodeScanRevision.value
    return (pendingAddedNodeScans.get(rootGraph)?.get(executionId) ?? 0) > 0
  }

  function retireResolvedMissingNodePromptError(rootGraphId: RootGraphId) {
    if (missingNodesStore.missingNodesErrorFor(rootGraphId)?.nodeTypes.length)
      return
    if (!isMissingNodePromptError(promptErrorFor(rootGraphId))) return
    updateRunErrors(rootGraphId, { promptError: null })
  }

  const missingNodePresenceOfRootsWithMissingNodePromptErrors = computed(
    () =>
      new Map(
        [...runErrorsByRoot.value]
          .filter(([, state]) => isMissingNodePromptError(state.promptError))
          .map(([rootGraphId]) => [
            rootGraphId,
            !!missingNodesStore.missingNodesErrorFor(rootGraphId)?.nodeTypes
              .length
          ])
      )
  )

  watch(
    missingNodePresenceOfRootsWithMissingNodePromptErrors,
    (next, previous) => {
      for (const [rootGraphId, hasMissingNodes] of next) {
        if (hasMissingNodes || !previous.get(rootGraphId)) continue
        if (isGraphLoading(findLiveRootGraph(rootGraphId))) continue
        retireResolvedMissingNodePromptError(rootGraphId)
      }
    },
    { flush: 'sync' }
  )

  function classifyMissingResource(
    surfaces: ValidationErrorSurface[],
    { models, media }: MissingResourceCandidates
  ): MissingResourceAbsorption | null {
    for (const { executionId, error } of surfaces) {
      const kind = classifyValidationErrorAbsorption(
        models ?? null,
        media ?? null,
        error,
        executionId
      )
      if (kind) return kind
    }
    return null
  }

  function reconcileAbsorbedErrors(
    rootGraphId: RootGraphId,
    { models, media }: MissingResourceCandidates,
    previous?: MissingResourceCandidates
  ) {
    const rootGraph = findLiveRootGraph(rootGraphId)
    if (isGraphLoading(rootGraph)) return
    const state = runErrorsFor(rootGraphId)
    if (!state?.nodeErrors) return
    const record = state.nodeErrors

    const current = { models, media }
    const possiblyMissing = {
      models: withUnverifiedAsMissing(models),
      media: withUnverifiedAsMissing(media)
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
      error: NodeValidationError
    ) => boolean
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
            error
          ),
          error
        )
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
    candidates: MissingResourceCandidates
  ) {
    reconcileAbsorbedErrors(rootGraphId, candidates)
  }

  function currentResourceCandidates(
    rootGraphId: RootGraphId
  ): MissingResourceCandidates {
    return {
      models: missingModelStore.missingModelCandidatesFor(rootGraphId),
      media: missingMediaStore.missingMediaCandidatesFor(rootGraphId)
    }
  }

  const resourceCandidatesOfRootsWithNodeErrors = computed(
    () =>
      new Map(
        [...runErrorsByRoot.value]
          .filter(([, state]) => state.nodeErrors)
          .map(([rootGraphId]) => [
            rootGraphId,
            currentResourceCandidates(rootGraphId)
          ])
      )
  )

  watch(resourceCandidatesOfRootsWithNodeErrors, (next, previous) => {
    for (const [rootGraphId, candidates] of next) {
      const before = previous.get(rootGraphId)
      if (
        before?.models === candidates.models &&
        before?.media === candidates.media
      )
        continue
      reconcileAbsorbedErrors(rootGraphId, candidates, before)
    }
  })

  /** Replaces the root graph's node errors; empty or null means the run produced none. */
  function recordNodeErrors(
    rootGraphId: RootGraphId,
    nodeErrors: Record<string, NodeError> | null,
    jobId: string | null = null
  ) {
    const record =
      nodeErrors && Object.keys(nodeErrors).length > 0 ? nodeErrors : null
    updateRunErrors(rootGraphId, {
      nodeErrors: record,
      nodeErrorsJobId: record ? jobId : null,
      absorbedValidationErrors: new WeakMap()
    })
    if (!record) return
    const rootGraph = findLiveRootGraph(rootGraphId)
    if (rootGraph) captureValidationErrorSurfaces(rootGraph, record)
    reconcileAbsorbedErrors(rootGraphId, currentResourceCandidates(rootGraphId))
  }

  /**
   * Records submission `jobId`'s node errors. An empty response keeps errors
   * already recorded for `jobId` and clears any other job's.
   */
  function recordSubmissionNodeErrors(
    rootGraphId: RootGraphId,
    nodeErrors: Record<string, NodeError> | null | undefined,
    jobId: string | undefined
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

  function showsErrorsTab(): boolean {
    return useSettingStore().get('Comfy.RightSidePanel.ShowErrorsTab')
  }

  const viewedRootGraph = computed(
    () => useCanvasStore().currentGraph?.rootGraph ?? null
  )
  const viewedDiagnostics = computed(() =>
    viewedRootGraph.value ? diagnosticsFor(viewedRootGraph.value) : null
  )

  function isViewedRootGraph(rootGraphId: RootGraphId): boolean {
    return useCanvasStore().rootGraphId === rootGraphId
  }

  function showErrorOverlayIfErrorsTabShown(rootGraphId: RootGraphId) {
    if (showsErrorsTab()) showErrorOverlay(rootGraphId)
  }

  function showErrorOverlayIfViewed(rootGraphId: RootGraphId) {
    if (isViewedRootGraph(rootGraphId))
      showErrorOverlayIfErrorsTabShown(rootGraphId)
  }

  function surfaceNodeErrors(
    rootGraphId: RootGraphId,
    nodeErrors: Record<string, NodeError>,
    jobId: string
  ) {
    recordNodeErrors(rootGraphId, nodeErrors, jobId)
    if (nodeErrorsFor(rootGraphId)) showErrorOverlayIfViewed(rootGraphId)
  }

  function recordExecutionError(
    rootGraphId: RootGraphId,
    detail: ExecutionErrorWsMessage
  ) {
    updateRunErrors(rootGraphId, { executionError: detail })
  }

  function showExecutionError(
    rootGraphId: RootGraphId,
    detail: ExecutionErrorWsMessage
  ) {
    if (!isViewedRootGraph(rootGraphId)) return
    if (showsErrorsTab()) {
      showErrorOverlay(rootGraphId)
    } else {
      useDialogService().showExecutionErrorDialog(detail)
    }
  }

  function recordPromptError(
    rootGraphId: RootGraphId,
    promptError: PromptError
  ) {
    updateRunErrors(rootGraphId, { promptError, promptErrorRecordedAt: null })
  }

  /** Records a run the server refused at submission; runs queued before it don't clear it. */
  function recordSubmissionRefusal(
    rootGraphId: RootGraphId,
    promptError: PromptError
  ) {
    updateRunErrors(rootGraphId, {
      promptError,
      promptErrorRecordedAt: performance.now()
    })
  }

  function showErrorOverlay(rootGraphId: RootGraphId) {
    errorOverlayRootGraphId.value = rootGraphId
  }

  function dismissErrorOverlay() {
    errorOverlayRootGraphId.value = null
  }

  function isErrorOverlayOpenFor(rootGraphId: RootGraphId | undefined) {
    return (
      rootGraphId !== undefined && errorOverlayRootGraphId.value === rootGraphId
    )
  }

  function clearRunErrors(rootGraphId: RootGraphId) {
    runErrorsByRoot.value.delete(rootGraphId)
    if (errorOverlayRootGraphId.value === rootGraphId) dismissErrorOverlay()
  }

  function promptErrorOutlivesJob(
    rootGraphId: RootGraphId,
    jobSubmittedAt: number | undefined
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
    jobSubmittedAt?: number
  ) {
    updateRunErrors(
      rootGraphId,
      promptErrorOutlivesJob(rootGraphId, jobSubmittedAt)
        ? { executionError: null }
        : { executionError: null, promptError: null }
    )
    if (
      errorOverlayRootGraphId.value === rootGraphId &&
      !nodeErrorsFor(rootGraphId) &&
      !promptErrorFor(rootGraphId)
    ) {
      dismissErrorOverlay()
    }
  }

  /** Clears the prompt error when a job ends, unless it was recorded after that job was submitted. */
  function clearPromptError(rootGraphId: RootGraphId, jobSubmittedAt?: number) {
    if (promptErrorOutlivesJob(rootGraphId, jobSubmittedAt)) return
    updateRunErrors(rootGraphId, { promptError: null })
  }

  function clearSimpleNodeErrorsFromRecord(
    nodeErrors: Record<string, NodeError>,
    executionId: NodeExecutionId,
    slotName?: string
  ): Record<string, NodeError> | null {
    if (!(executionId in nodeErrors)) return null
    const nodeError = nodeErrors[executionId]

    const isSlotScoped = slotName !== undefined
    const relevantErrors = isSlotScoped
      ? errorsForSlot(nodeError.errors, slotName)
      : nodeError.errors

    if (relevantErrors.length === 0) return null
    if (!relevantErrors.every((e) => SIMPLE_ERROR_TYPES.has(e.type))) {
      return null
    }

    const updated = { ...nodeErrors }
    const remainingErrors = isSlotScoped
      ? nodeError.errors.filter((error) => !relevantErrors.includes(error))
      : []
    if (remainingErrors.length === 0) delete updated[executionId]
    else updated[executionId] = { ...nodeError, errors: remainingErrors }
    return updated
  }

  function getLiftedErrorSourceTargets(
    rootGraph: LGraph,
    executionId: NodeExecutionId,
    slotName: string
  ): SlotNodeErrorClearTarget[] {
    const surfaced = diagnosticsFor(rootGraph).surfacedNodeErrors
    if (!surfaced) return []

    return Object.values(surfaced).flatMap((surface) =>
      surface.errors.flatMap((error): SlotNodeErrorClearTarget[] => {
        const source = getLiftedErrorSource(error)
        if (!source) return []

        const sourceExecutionId = tryNormalizeNodeExecutionId(
          source.source_execution_id
        )
        if (!sourceExecutionId) return []

        const clearsThisError = resolveLiftChain(
          rootGraph,
          sourceExecutionId,
          source.source_input_name
        ).some(
          (level) =>
            level.hostExecId === executionId && level.hostInputName === slotName
        )
        return clearsThisError
          ? [
              {
                executionId: sourceExecutionId,
                slotName: source.source_input_name,
                useRecordedBounds: true
              }
            ]
          : []
      })
    )
  }

  function getRawClearTargets(
    rootGraph: LGraph,
    executionId: NodeExecutionId,
    slotName: string
  ): SlotNodeErrorClearTarget[] {
    return [
      { executionId, slotName },
      ...getLiftedErrorSourceTargets(rootGraph, executionId, slotName)
    ]
  }

  function getTargetRangeOptions(
    errors: NodeError['errors'],
    fallback: { min?: number; max?: number }
  ): { min?: number; max?: number } {
    for (const error of errors) {
      const { min, max } = getInputConfigBounds(error)
      if (min === undefined && max === undefined) continue
      return {
        min: typeof min === 'number' ? min : fallback.min,
        max: typeof max === 'number' ? max : fallback.max
      }
    }
    return fallback
  }

  function isTargetStillOutOfRange(
    nodeErrors: Record<string, NodeError>,
    target: SlotNodeErrorClearTarget,
    value: number,
    callerOptions: { min?: number; max?: number }
  ): boolean {
    if (!(target.executionId in nodeErrors)) return false
    const nodeError = nodeErrors[target.executionId]

    const errors = errorsForSlot(nodeError.errors, target.slotName)
    const options = target.useRecordedBounds
      ? getTargetRangeOptions(errors, callerOptions)
      : callerOptions

    return isValueStillOutOfRange(value, errors, options)
  }

  function clearTargets(
    rootGraphId: RootGraphId,
    targets: { executionId: NodeExecutionId; slotName?: string }[]
  ): void {
    const nodeErrors = nodeErrorsFor(rootGraphId)
    if (!nodeErrors) return

    let updated = nodeErrors
    for (const target of targets) {
      updated =
        clearSimpleNodeErrorsFromRecord(
          updated,
          target.executionId,
          target.slotName
        ) ?? updated
    }

    if (updated === nodeErrors) return
    updateRunErrors(rootGraphId, {
      nodeErrors: Object.keys(updated).length > 0 ? updated : null
    })
  }

  /**
   * Removes a node's errors in `rootGraph` if they are all simple,
   * auto-resolvable types. With `slotName`, only that slot's errors are
   * checked and boundary-lifted errors are cleared at their interior source.
   */
  function clearSimpleNodeErrors(
    rootGraph: LGraph,
    executionId: NodeExecutionId,
    slotName?: string
  ): void {
    clearTargets(
      toRootGraphId(rootGraph.id),
      slotName === undefined
        ? [{ executionId }]
        : getRawClearTargets(rootGraph, executionId, slotName)
    )
  }

  function clearSlotErrorsWithRangeCheck(
    rootGraph: LGraph,
    executionId: NodeExecutionId,
    widgetName: string,
    newValue: unknown,
    options?: { min?: number; max?: number }
  ): void {
    const rootGraphId = toRootGraphId(rootGraph.id)
    const nodeErrors = nodeErrorsFor(rootGraphId)
    if (!nodeErrors) return

    const targets = getRawClearTargets(rootGraph, executionId, widgetName)
    const clearableTargets =
      typeof newValue === 'number'
        ? targets.filter(
            (target) =>
              !isTargetStillOutOfRange(
                nodeErrors,
                target,
                newValue,
                options ?? {}
              )
          )
        : targets

    clearTargets(rootGraphId, clearableTargets)
  }

  function clearWidgetRelatedErrors({
    rootGraph,
    executionId,
    errorInputName,
    widgetName,
    newValue,
    bounds
  }: WidgetRelatedErrorsClear): void {
    const rootGraphId = toRootGraphId(rootGraph.id)
    clearSlotErrorsWithRangeCheck(
      rootGraph,
      executionId,
      errorInputName,
      newValue,
      bounds
    )
    missingModelStore.removeMissingModelByWidget(
      rootGraphId,
      executionId,
      widgetName
    )
    missingMediaStore.removeMissingMediaByWidget(
      rootGraphId,
      executionId,
      widgetName
    )
  }

  function surfaceMissingModels(
    rootGraphId: RootGraphId,
    models: MissingModelCandidate[],
    options?: { silent?: boolean }
  ) {
    missingModelStore.setMissingModels(rootGraphId, models)
    if (!options?.silent && missingModelStore.hasMissingModels(rootGraphId))
      showErrorOverlayIfViewed(rootGraphId)
  }

  function surfaceMissingMedia(
    rootGraphId: RootGraphId,
    media: MissingMediaCandidate[],
    options?: { silent?: boolean }
  ) {
    missingMediaStore.setMissingMedia(rootGraphId, media)
    if (!options?.silent && missingMediaStore.hasMissingMedia(rootGraphId))
      showErrorOverlayIfViewed(rootGraphId)
  }

  function createDiagnostics(rootGraph: LGraph): GraphDiagnostics {
    const rootGraphId = computed(() => toRootGraphId(rootGraph.id))
    const nodeErrors = computed(() => nodeErrorsFor(rootGraphId.value))
    const executionError = computed(() => executionErrorFor(rootGraphId.value))
    const promptError = computed(() => promptErrorFor(rootGraphId.value))

    const surfacedNodeErrors = computed(() =>
      nodeErrors.value
        ? liftNodeErrorsToBoundary(rootGraph, nodeErrors.value)
        : null
    )

    const errorClassification = computed(() =>
      classifyPanelErrors({
        promptError: promptError.value,
        executionError: executionError.value,
        nodeErrors: surfacedNodeErrors.value,
        missingModels: missingModelStore.visibleMissingModelCandidatesFor(
          rootGraphId.value
        ),
        missingMedia: missingMediaStore.visibleMissingMediaCandidatesFor(
          rootGraphId.value
        ),
        hasMissingNodes: missingNodesStore.hasMissingNodes(rootGraphId.value)
      })
    )

    const blockingErrorNodeLocatorIds = computed(() => {
      const classification = errorClassification.value
      const executionIds = classification.nodeErrors
        .filter(({ errors }) => errors.some(({ absorption }) => !absorption))
        .map(({ rawNodeId }) => rawNodeId)
      if (classification.executionError?.rawNodeId != null) {
        executionIds.push(classification.executionError.rawNodeId)
      }
      return locatorIdsOf(rootGraph, ancestorsOf(executionIds))
    })

    const allErrorExecutionIds = computed(() => {
      const ids = Object.keys(surfacedNodeErrors.value ?? {})
      const nodeId = executionError.value?.node_id
      if (nodeId != null) ids.push(String(nodeId))
      return ids
    })

    const executionErrorNodeLocatorId = computed(() => {
      const nodeId = executionError.value?.node_id
      if (nodeId == null) return null
      return executionIdToNodeLocatorId(rootGraph, String(nodeId)) ?? null
    })

    const nodeErrorsByLocatorId = computed(() => {
      const map = new Map<NodeLocatorId, NodeError>()
      for (const [executionId, nodeError] of Object.entries(
        surfacedNodeErrors.value ?? {}
      )) {
        const locatorId = executionIdToNodeLocatorId(rootGraph, executionId)
        if (locatorId) map.set(locatorId, nodeError)
      }
      return map
    })

    const errorAncestorExecutionIds = computed(() =>
      ancestorsOf(allErrorExecutionIds.value)
    )

    const missingModelLocatorIds = computed(() =>
      locatorIdsOf(
        rootGraph,
        missingModelStore.missingModelNodeIds(rootGraphId.value)
      )
    )
    const missingMediaLocatorIds = computed(() =>
      locatorIdsOf(
        rootGraph,
        missingMediaStore.missingMediaNodeIds(rootGraphId.value)
      )
    )

    const missingResourceAncestorExecutionIds = computed(() =>
      ancestorsOf([
        ...missingModelStore.missingModelNodeIds(rootGraphId.value),
        ...missingMediaStore.missingMediaNodeIds(rootGraphId.value),
        ...missingNodesStore.missingNodeExecutionIds(rootGraphId.value)
      ])
    )

    const hasMissingError = computed(
      () =>
        missingNodesStore.hasMissingNodes(rootGraphId.value) ||
        missingModelStore.hasMissingModels(rootGraphId.value) ||
        missingMediaStore.hasMissingMedia(rootGraphId.value)
    )

    function getNodeErrors(locatorId: NodeLocatorId) {
      return nodeErrorsByLocatorId.value.get(locatorId)
    }

    return {
      get rootGraphId() {
        return rootGraphId.value
      },
      get nodeErrors() {
        return nodeErrors.value
      },
      get surfacedNodeErrors() {
        return surfacedNodeErrors.value
      },
      get errorClassification() {
        return errorClassification.value
      },
      get blockingErrorNodeLocatorIds() {
        return blockingErrorNodeLocatorIds.value
      },
      get allErrorExecutionIds() {
        return allErrorExecutionIds.value
      },
      get executionErrorNodeLocatorId() {
        return executionErrorNodeLocatorId.value
      },
      get hasMissingError() {
        return hasMissingError.value
      },
      get hasAnyError() {
        return (
          !!executionError.value ||
          !!promptError.value ||
          nodeErrors.value !== null ||
          hasMissingError.value
        )
      },
      getNodeErrors,
      slotHasError(locatorId, slotName) {
        const nodeError = getNodeErrors(locatorId)
        return !!nodeError && hasErrorForSlot(nodeError.errors, slotName)
      },
      hasMissingModelOnNode(locatorId) {
        return missingModelLocatorIds.value.has(locatorId)
      },
      hasMissingMediaOnNode(locatorId) {
        return missingMediaLocatorIds.value.has(locatorId)
      },
      isContainerWithInternalError(node) {
        return containsNode(rootGraph, errorAncestorExecutionIds.value, node)
      },
      isContainerWithMissingResource(node) {
        return containsNode(
          rootGraph,
          missingResourceAncestorExecutionIds.value,
          node
        )
      },
      errorNodeIdsIn(owningGraphId) {
        return nodeIdsOwnedBy(
          rootGraph,
          owningGraphId,
          allErrorExecutionIds.value
        )
      },
      missingResourceNodeIdsIn(owningGraphId) {
        return nodeIdsOwnedBy(
          rootGraph,
          owningGraphId,
          missingResourceAncestorExecutionIds.value
        )
      }
    }
  }

  function graphEffectsOf(graph: LGraph): GraphEffects {
    const existing = graphEffects.get(graph)
    if (existing) return existing
    const scope = effectScope(true)
    const entry = {
      scope,
      diagnostics: scope.run(() => createDiagnostics(graph))!
    }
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
            missingModelStore.missingModelNodeIds(rootGraphId)
          ),
          missingMediaExecutionIds: ancestorsOf(
            missingMediaStore.missingMediaNodeIds(rootGraphId)
          ),
          missingNodeExecutionIds: ancestorsOf(
            missingNodesStore.missingNodeExecutionIds(rootGraphId)
          )
        }
      })
    )
  }

  return {
    nodeErrorsFor,
    executionErrorFor,
    promptErrorFor,
    diagnosticsFor,
    viewedRootGraph,
    viewedDiagnostics,
    syncLegacyErrorFlags,

    recordNodeErrors,
    recordSubmissionNodeErrors,
    surfaceNodeErrors,
    recordExecutionError,
    recordPromptError,
    recordSubmissionRefusal,

    clearRunErrors,
    clearExecutionStartErrors,
    clearPromptError,
    retireResolvedMissingNodePromptError,
    retireResolvedMissingResourceErrors,

    isErrorOverlayOpenFor,
    showExecutionError,
    showErrorOverlay,
    showErrorOverlayIfErrorsTabShown,
    dismissErrorOverlay,

    beginAddedNodeErrorScan,
    hasPendingAddedNodeErrorScan,

    clearSimpleNodeErrors,
    clearWidgetRelatedErrors,

    surfaceMissingModels,
    surfaceMissingMedia
  }
})
