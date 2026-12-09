import { omit } from 'es-toolkit'
import { defineStore } from 'pinia'
import { computed, ref, toRaw, watch } from 'vue'
import { whenever } from '@vueuse/core'

import { classifyPanelErrors } from '@/utils/errorSeverityClassification'
import { classifyValidationErrorAbsorption } from '@/utils/missingResourceAbsorption'
import type { MissingResourceAbsorption } from '@/utils/missingResourceAbsorption'

import { useNodeErrorFlagSync } from '@/composables/graph/useNodeErrorFlagSync'
import {
  getLiftedErrorSource,
  liftNodeErrorsToBoundary,
  resolveLiftChain
} from '@/core/graph/subgraph/liftNodeErrorsToBoundary'
import type { LGraphNode, LGraph } from '@/lib/litegraph/src/litegraph'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'
import type { MissingMediaCandidate } from '@/platform/workflowErrors/missingMedia/types'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useApp } from '@/scripts/appInstance'
import { isGraphLoading } from '@/core/graph/graphLoadState'
import { useDialogService } from '@/services/dialogService'
import type { ExecutionErrorWsMessage } from '@comfyorg/api-client/executionTypes'
import type { NodeError, PromptError } from '@comfyorg/api-client/types'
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
import type { UUID } from '@/utils/uuid'
import { zeroUuid } from '@comfyorg/graph-model/uuid'
import {
  SIMPLE_ERROR_TYPES,
  errorsForSlot,
  getInputConfigBounds,
  hasErrorForSlot,
  isMissingNodePromptError,
  isValueStillOutOfRange
} from '@/utils/executionErrorUtil'
import type { NodeValidationError } from '@/utils/executionErrorUtil'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'

interface SlotNodeErrorClearTarget {
  executionId: NodeExecutionId
  slotName: string
  /** Interior targets validate against the bounds recorded on their errors. */
  useRecordedBounds?: boolean
}

interface ValidationErrorSurface {
  executionId: NodeExecutionId
  error: NodeValidationError
}

// undefined means no verdict yet; null or [] means a verified empty result.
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

/** Execution error state: node errors, runtime errors, prompt errors, and missing assets. */
export const useExecutionErrorStore = defineStore('executionError', () => {
  const workflowStore = useWorkflowStore()
  const canvasStore = useCanvasStore()
  const missingModelStore = useMissingModelStore()
  const missingNodesStore = useMissingNodesErrorStore()
  const missingMediaStore = useMissingMediaStore()

  /**
   * Run errors belong to the workflow that produced them, so they are parked
   * under its path and root graph id and follow that graph back into view
   * rather than being discarded when another workflow is loaded.
   */
  const runErrorsByWorkflow = ref(new Map<string, RunErrorState>())
  const nodeWarningsByJob = ref(new Map<string, Record<string, string[]>>())
  const activeRunErrorKey = ref<string | null>(`:${zeroUuid}`)
  const isErrorOverlayOpen = ref(false)

  const activeRunErrors = computed<RunErrorState | undefined>(() =>
    activeRunErrorKey.value === null
      ? undefined
      : runErrorsByWorkflow.value.get(activeRunErrorKey.value)
  )

  const lastNodeErrors = computed(
    () => activeRunErrors.value?.nodeErrors ?? null
  )
  const lastExecutionError = computed(
    () => activeRunErrors.value?.executionError ?? null
  )
  const lastPromptError = computed(
    () => activeRunErrors.value?.promptError ?? null
  )
  const lastNodeWarnings = computed(() => {
    const jobId = activeRunErrors.value?.nodeWarningsJobId
    return (jobId && nodeWarningsByJob.value.get(jobId)) || null
  })

  function updateRunErrors(patch: Partial<RunErrorState>, key: string | null) {
    if (key === null) return

    const next: RunErrorState = {
      absorbedValidationErrors: new WeakMap(),
      nodeErrors: null,
      nodeErrorsJobId: null,
      executionError: null,
      promptError: null,
      nodeWarningsJobId: null,
      promptErrorRecordedAt: null,
      ...runErrorsByWorkflow.value.get(key),
      ...patch
    }

    if (
      !next.nodeErrors &&
      !next.executionError &&
      !next.promptError &&
      !next.nodeWarningsJobId
    ) {
      runErrorsByWorkflow.value.delete(key)
    } else {
      runErrorsByWorkflow.value.set(key, next)
    }
  }

  function runErrorKey(graphId: UUID, workflowPath?: string) {
    return `${workflowPath ?? workflowStore.activeWorkflow?.path ?? ''}:${graphId}`
  }

  function moveRunErrors(
    graphId: UUID,
    oldWorkflowPath: string,
    newWorkflowPath: string
  ) {
    const oldKey = runErrorKey(graphId, oldWorkflowPath)
    const newKey = runErrorKey(graphId, newWorkflowPath)
    if (oldKey === newKey) return

    const runErrors = runErrorsByWorkflow.value.get(oldKey)
    if (runErrors) runErrorsByWorkflow.value.set(newKey, runErrors)
    else runErrorsByWorkflow.value.delete(newKey)
    runErrorsByWorkflow.value.delete(oldKey)

    if (activeRunErrorKey.value === oldKey) {
      activeRunErrorKey.value = newKey
    }
  }

  function captureRunErrorKey() {
    return activeRunErrorKey.value
  }

  /**
   * Point the store at the run errors of `graphId`. `null` detaches it, so a
   * discarded graph shows nothing until the next one is loaded. The overlay is
   * dismissed on every move so it only ever reopens for the graph in front.
   */
  function setActiveGraph(graphId: UUID | null, workflowPath?: string) {
    const key = graphId === null ? null : runErrorKey(graphId, workflowPath)
    if (key === activeRunErrorKey.value) return
    activeRunErrorKey.value = key
    isErrorOverlayOpen.value = false
  }

  const pendingAddedNodeScans = new WeakMap<
    LGraph,
    Map<NodeExecutionId, number>
  >()
  const pendingAddedNodeScanRevision = ref(0)
  // Preserve the lifted host identity so retirement still matches after node deletion.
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
    nodeErrors: Record<string, NodeError>
  ): void {
    const rootGraph = useApp().rootGraphOrUndefined
    if (!rootGraph) return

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
    executionId: NodeExecutionId,
    nodeError: NodeError,
    error: NodeValidationError
  ): ValidationErrorSurface[] {
    const rawError = toRaw(error)
    const cached = validationErrorSurfaces.get(rawError)
    if (cached) return cached

    const rootGraph = useApp().rootGraphOrUndefined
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
    // Subscribe callers to changes in the non-reactive WeakMap.
    void pendingAddedNodeScanRevision.value
    return (pendingAddedNodeScans.get(rootGraph)?.get(executionId) ?? 0) > 0
  }

  /**
   * Also called after a graph load settles: the sync watcher below skips
   * transitions that happen while a load is in flight, and no later
   * transition reruns it.
   */
  function retireResolvedMissingNodePromptError() {
    if (missingNodesStore.missingNodesError?.nodeTypes.length) return
    if (!isMissingNodePromptError(lastPromptError.value)) return
    updateRunErrors({ promptError: null }, activeRunErrorKey.value)
  }

  whenever(
    () => !missingNodesStore.missingNodesError?.nodeTypes.length,
    () => {
      if (isGraphLoading(useApp().rootGraphOrUndefined)) return
      retireResolvedMissingNodePromptError()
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

  /**
   * The model/media analog of the missing-node retirement above: when a
   * candidate leaves the store (installed + refreshed, node deleted or
   * bypassed), the validation errors it was absorbing must retire with it —
   * otherwise resolving the resource resurfaces them as blocking errors.
   * Matching is by content, so a rescan that rebuilds equivalent candidates
   * retires nothing.
   */
  function reconcileAbsorbedErrors(
    { models, media }: MissingResourceCandidates,
    key: string | null,
    previous?: MissingResourceCandidates
  ) {
    if (
      isGraphLoading(useApp().rootGraphOrUndefined) ||
      key === null ||
      key !== activeRunErrorKey.value
    )
      return
    const state = activeRunErrors.value
    if (!state?.nodeErrors) return
    const record = state.nodeErrors

    const possiblyMissingModels =
      models?.map((candidate) =>
        candidate.isMissing === undefined
          ? { ...candidate, isMissing: true }
          : candidate
      ) ?? null
    const possiblyMissingMedia =
      media?.map((candidate) =>
        candidate.isMissing === undefined
          ? { ...candidate, isMissing: true }
          : candidate
      ) ?? null

    const current = { models, media }
    const possiblyMissing = {
      models: possiblyMissingModels,
      media: possiblyMissingMedia
    }
    const updated = filterNodeErrors(record, (surfaces, error) => {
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
    if (updated !== record) updateRunErrors({ nodeErrors: updated }, key)
  }

  function filterNodeErrors(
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
          resolveValidationErrorSurfaces(executionId, nodeError, error),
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
    candidates: MissingResourceCandidates,
    key: string | null = activeRunErrorKey.value
  ) {
    reconcileAbsorbedErrors(candidates, key)
  }

  watch(
    () => ({
      key: activeRunErrorKey.value,
      models: missingModelStore.missingModelCandidates,
      media: missingMediaStore.missingMediaCandidates
    }),
    (next, previous) => {
      if (next.key !== previous.key) return
      reconcileAbsorbedErrors(next, next.key, previous)
    }
  )

  /**
   * Replaces the full record; empty or null means the run produced no errors.
   *
   * `key` files the errors against the workflow that produced them, which is
   * not necessarily the one on screen. Build it with `runErrorKey`. It defaults
   * to the visible workflow for callers that record synchronously while
   * submitting it.
   */
  function recordNodeErrors(
    nodeErrors: Record<string, NodeError> | null,
    key: string | null = activeRunErrorKey.value,
    jobId: string | null = null
  ) {
    const record =
      nodeErrors && Object.keys(nodeErrors).length > 0 ? nodeErrors : null
    updateRunErrors(
      {
        nodeErrors: record,
        nodeErrorsJobId: record ? jobId : null,
        absorbedValidationErrors: new WeakMap()
      },
      key
    )
    if (record && key !== null && key === activeRunErrorKey.value) {
      captureValidationErrorSurfaces(record)
      reconcileAbsorbedErrors(
        {
          models: missingModelStore.missingModelCandidates,
          media: missingMediaStore.missingMediaCandidates
        },
        key
      )
    }
  }

  /**
   * Records submission `jobId`'s node errors under `key`. An empty response
   * keeps errors already recorded for `jobId` and clears any other job's.
   */
  function recordSubmissionNodeErrors(
    nodeErrors: Record<string, NodeError> | null | undefined,
    key: string | null,
    jobId: string | undefined
  ) {
    if (nodeErrors && Object.keys(nodeErrors).length > 0) {
      recordNodeErrors(nodeErrors, key, jobId ?? null)
      return
    }
    const recordedJobId =
      key === null ? null : runErrorsByWorkflow.value.get(key)?.nodeErrorsJobId
    if (jobId === undefined || recordedJobId !== jobId) {
      recordNodeErrors(null, key)
    }
  }

  /**
   * Records `nodeErrors` of job `jobId` under `key` and opens the error
   * overlay when that run is on screen.
   */
  function surfaceNodeErrors(
    nodeErrors: Record<string, NodeError>,
    key: string,
    jobId: string
  ) {
    recordNodeErrors(nodeErrors, key, jobId)
    if (
      key === activeRunErrorKey.value &&
      hasNodeError.value &&
      useSettingStore().get('Comfy.RightSidePanel.ShowErrorsTab')
    ) {
      showErrorOverlay()
    }
  }

  function recordExecutionError(
    detail: ExecutionErrorWsMessage,
    key: string | null = activeRunErrorKey.value
  ) {
    updateRunErrors({ executionError: detail }, key)
  }

  function showExecutionError(
    detail: ExecutionErrorWsMessage,
    key: string | null = activeRunErrorKey.value
  ) {
    if (key === null || key !== activeRunErrorKey.value) return

    if (useSettingStore().get('Comfy.RightSidePanel.ShowErrorsTab')) {
      showErrorOverlay()
    } else {
      useDialogService().showExecutionErrorDialog(detail)
    }
  }

  function recordPromptError(
    promptError: PromptError,
    key: string | null = activeRunErrorKey.value
  ) {
    updateRunErrors({ promptError, promptErrorRecordedAt: null }, key)
  }

  /** Records a run the server refused at submission; runs queued before it don't clear it. */
  function recordSubmissionRefusal(
    promptError: PromptError,
    key: string | null = activeRunErrorKey.value
  ) {
    updateRunErrors(
      { promptError, promptErrorRecordedAt: performance.now() },
      key
    )
  }

  function recordNodeWarning(
    jobId: string,
    executionId: string,
    message: string
  ) {
    const warnings = nodeWarningsByJob.value.get(jobId)
    nodeWarningsByJob.value.set(jobId, {
      ...warnings,
      [executionId]: [...(warnings?.[executionId] ?? []), message]
    })
  }

  function showNodeWarningsOfJob(jobId: string, key: string | null) {
    updateRunErrors({ nodeWarningsJobId: jobId }, key)
  }

  function removeNodeWarnings(executionId: string) {
    const jobId = activeRunErrors.value?.nodeWarningsJobId
    const warnings = jobId && nodeWarningsByJob.value.get(jobId)
    if (!warnings) return
    const removed = Object.keys(warnings).filter(
      (id) => id === executionId || id.startsWith(`${executionId}:`)
    )
    if (!removed.length) return
    const remaining = omit(warnings, removed)
    if (Object.keys(remaining).length > 0)
      nodeWarningsByJob.value.set(jobId, remaining)
    else nodeWarningsByJob.value.delete(jobId)
  }

  function pruneNodeWarnings(isLiveJob: (jobId: string) => boolean) {
    const shown = new Set(
      [...runErrorsByWorkflow.value.values()].map(
        (state) => state.nodeWarningsJobId
      )
    )
    for (const jobId of nodeWarningsByJob.value.keys()) {
      if (!shown.has(jobId) && !isLiveJob(jobId))
        nodeWarningsByJob.value.delete(jobId)
    }
  }

  function showErrorOverlay() {
    isErrorOverlayOpen.value = true
  }

  function dismissErrorOverlay() {
    isErrorOverlayOpen.value = false
  }

  /** Clear error state produced by a run. Missing-resource state describes the
   *  loaded graph rather than the run, so only replacing or discarding the
   *  graph invalidates it. Warnings stay until another job takes focus. */
  function clearRunErrors() {
    updateRunErrors(
      {
        absorbedValidationErrors: new WeakMap(),
        nodeErrors: null,
        executionError: null,
        promptError: null,
        promptErrorRecordedAt: null
      },
      activeRunErrorKey.value
    )
    isErrorOverlayOpen.value = false
  }

  function promptErrorOutlivesJob(
    key: string | null,
    jobSubmittedAt: number | undefined
  ) {
    const recordedAt =
      key === null
        ? null
        : runErrorsByWorkflow.value.get(key)?.promptErrorRecordedAt
    return (
      jobSubmittedAt !== undefined &&
      recordedAt != null &&
      recordedAt > jobSubmittedAt
    )
  }

  /** Clears the errors a job's start makes obsolete; a prompt error recorded after the job was submitted outlives it. */
  function clearExecutionStartErrors(
    key: string | null = activeRunErrorKey.value,
    jobSubmittedAt?: number
  ) {
    updateRunErrors(
      promptErrorOutlivesJob(key, jobSubmittedAt)
        ? { executionError: null }
        : { executionError: null, promptError: null },
      key
    )
    if (
      key === activeRunErrorKey.value &&
      !lastNodeErrors.value &&
      !lastPromptError.value
    ) {
      isErrorOverlayOpen.value = false
    }
  }

  /** Clears the prompt error when a job ends, unless it was recorded after that job was submitted. */
  function clearPromptError(
    key: string | null = activeRunErrorKey.value,
    jobSubmittedAt?: number
  ) {
    if (promptErrorOutlivesJob(key, jobSubmittedAt)) return
    updateRunErrors({ promptError: null }, key)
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

    if (isSlotScoped) {
      const remainingErrors = nodeError.errors.filter(
        (error) => !relevantErrors.includes(error)
      )
      if (remainingErrors.length === 0) {
        delete updated[executionId]
      } else {
        updated[executionId] = {
          ...nodeError,
          errors: remainingErrors
        }
      }
    } else {
      delete updated[executionId]
    }

    return updated
  }

  /**
   * Raw interior sources of lifted errors whose boundary chain passes through
   * `(executionId, slotName)`, so a fix at any host level — final surface or
   * intermediate — clears the error at its raw key.
   */
  function getLiftedErrorSourceTargets(
    executionId: NodeExecutionId,
    slotName: string
  ): SlotNodeErrorClearTarget[] {
    const surfaced = surfacedNodeErrors.value
    const rootGraph = useApp().rootGraphOrUndefined
    if (!surfaced || !rootGraph) return []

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

  /** Raw targets are keys into lastNodeErrors, not surfacedNodeErrors. */
  function getRawClearTargets(
    executionId: NodeExecutionId,
    slotName: string
  ): SlotNodeErrorClearTarget[] {
    return [
      { executionId, slotName },
      ...getLiftedErrorSourceTargets(executionId, slotName)
    ]
  }

  /**
   * Bounds recorded on the error win only for interior lifted targets, where
   * the caller's options describe the host widget rather than the interior
   * input. The base target keeps the caller's live widget bounds, which stay
   * authoritative when node definitions change after validation.
   */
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
    targets: { executionId: NodeExecutionId; slotName?: string }[]
  ): void {
    if (!lastNodeErrors.value) return

    let updated = lastNodeErrors.value
    for (const target of targets) {
      updated =
        clearSimpleNodeErrorsFromRecord(
          updated,
          target.executionId,
          target.slotName
        ) ?? updated
    }

    if (updated === lastNodeErrors.value) return
    updateRunErrors(
      { nodeErrors: Object.keys(updated).length > 0 ? updated : null },
      activeRunErrorKey.value
    )
  }

  /**
   * Removes a node's errors if they consist entirely of simple, auto-resolvable
   * types. When `slotName` is provided, only errors for that slot are checked
   * and boundary-lifted errors are also cleared through their raw interior
   * source. Node-scoped calls (no `slotName`) operate on the raw record key
   * only.
   */
  function clearSimpleNodeErrors(
    executionId: NodeExecutionId,
    slotName?: string
  ): void {
    clearTargets(
      slotName === undefined
        ? [{ executionId }]
        : getRawClearTargets(executionId, slotName)
    )
  }

  /**
   * Attempts to clear an error for a given widget, but avoids clearing it if
   * the error is a range violation and the new value is still out of bounds.
   * The base target validates against the caller's live widget bounds; each
   * interior lifted target validates against its own recorded bounds, so a
   * boundary input fanning out to inputs with different constraints clears
   * only the targets the new value satisfies.
   *
   * Note: `value_not_in_list` errors are optimistically cleared without
   * list-membership validation because combo widgets constrain choices to
   * valid values at the UI level, and the valid-values source varies
   * (asset system vs objectInfo) making runtime validation non-trivial.
   */
  function clearSlotErrorsWithRangeCheck(
    executionId: NodeExecutionId,
    widgetName: string,
    newValue: unknown,
    options?: { min?: number; max?: number }
  ): void {
    const nodeErrors = lastNodeErrors.value
    if (!nodeErrors) return

    const targets = getRawClearTargets(executionId, widgetName)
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

    clearTargets(clearableTargets)
  }

  /**
   * Clears both validation errors and missing model state for a widget.
   *
   * @param errorInputName Name matched against `error.extra_info.input_name`.
   * @param widgetName Widget name used for missing model/media lookup.
   */
  function clearWidgetRelatedErrors(
    executionId: NodeExecutionId,
    errorInputName: string,
    widgetName: string,
    newValue: unknown,
    options?: { min?: number; max?: number }
  ): void {
    clearSlotErrorsWithRangeCheck(
      executionId,
      errorInputName,
      newValue,
      options
    )
    missingModelStore.removeMissingModelByWidget(executionId, widgetName)
    missingMediaStore.removeMissingMediaByWidget(executionId, widgetName)
  }

  /** Set missing models and optionally open the error overlay. */
  function surfaceMissingModels(
    models: MissingModelCandidate[],
    options?: { silent?: boolean }
  ) {
    missingModelStore.setMissingModels(models)
    if (
      !options?.silent &&
      missingModelStore.hasMissingModels &&
      useSettingStore().get('Comfy.RightSidePanel.ShowErrorsTab')
    ) {
      showErrorOverlay()
    }
  }

  /** Set missing media and optionally open the error overlay. */
  function surfaceMissingMedia(
    media: MissingMediaCandidate[],
    options?: { silent?: boolean }
  ) {
    missingMediaStore.setMissingMedia(media)
    if (
      !options?.silent &&
      missingMediaStore.hasMissingMedia &&
      useSettingStore().get('Comfy.RightSidePanel.ShowErrorsTab')
    ) {
      showErrorOverlay()
    }
  }

  const lastExecutionErrorNodeLocatorId = computed(() => {
    const err = lastExecutionError.value
    if (!err) return null
    return executionIdToNodeLocatorId(
      useApp().rootGraphOrUndefined,
      String(err.node_id)
    )
  })

  const lastExecutionErrorNodeId = computed(() => {
    const locator = lastExecutionErrorNodeLocatorId.value
    if (!locator) return null
    const localId = workflowStore.nodeLocatorIdToNodeId(locator)
    return localId
  })

  const hasExecutionError = computed(() => !!lastExecutionError.value)

  const hasPromptError = computed(() => !!lastPromptError.value)

  const hasNodeError = computed(() => lastNodeErrors.value !== null)

  // Re-lifts only when the record changes; topology is assumed stable while errors are displayed.
  const surfacedNodeErrors = computed(() => {
    const rootGraph = useApp().rootGraphOrUndefined
    return lastNodeErrors.value && rootGraph
      ? liftNodeErrorsToBoundary(rootGraph, lastNodeErrors.value)
      : lastNodeErrors.value
  })

  const errorClassification = computed(() =>
    classifyPanelErrors({
      promptError: lastPromptError.value,
      executionError: lastExecutionError.value,
      nodeErrors: surfacedNodeErrors.value,
      missingModels: missingModelStore.visibleMissingModelCandidates,
      missingMedia: missingMediaStore.visibleMissingMediaCandidates,
      hasMissingNodes: missingNodesStore.hasMissingNodes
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

    const locators = new Set<NodeLocatorId>()
    for (const executionId of executionIds) {
      for (const ancestorId of getAncestorExecutionIds(executionId)) {
        const locator = executionIdToNodeLocatorId(
          useApp().rootGraphOrUndefined,
          ancestorId
        )
        if (locator) locators.add(locator)
      }
    }
    return locators
  })

  const hasMissingError = computed(
    () =>
      missingNodesStore.hasMissingNodes ||
      missingModelStore.hasMissingModels ||
      missingMediaStore.hasMissingMedia
  )

  const hasNonWarningIssue = computed(
    () =>
      hasExecutionError.value ||
      hasPromptError.value ||
      hasNodeError.value ||
      hasMissingError.value
  )

  const hasAnyError = computed(
    () => hasNonWarningIssue.value || lastNodeWarnings.value !== null
  )

  const allErrorExecutionIds = computed<string[]>(() => {
    const ids: string[] = []
    if (surfacedNodeErrors.value) {
      ids.push(...Object.keys(surfacedNodeErrors.value))
    }
    if (lastExecutionError.value) {
      const nodeId = lastExecutionError.value.node_id
      if (nodeId != null) {
        ids.push(String(nodeId))
      }
    }
    return ids
  })

  /** Graph node IDs (as strings) that have errors in the current graph scope. */
  const activeGraphErrorNodeIds = computed<Set<string>>(() => {
    const ids = new Set<string>()
    const rootGraph = useApp().rootGraphOrUndefined
    if (!rootGraph) return ids

    const activeGraph = canvasStore.currentGraph ?? rootGraph

    for (const executionId of allErrorExecutionIds.value) {
      const graphNode = getNodeByExecutionId(rootGraph, executionId)
      if (graphNode?.graph === activeGraph) {
        ids.add(String(graphNode.id))
      }
    }

    return ids
  })

  /** Map of node errors indexed by locator ID. */
  const nodeErrorsByLocatorId = computed<Record<NodeLocatorId, NodeError>>(
    () => {
      if (!surfacedNodeErrors.value) return {}

      const map: Record<NodeLocatorId, NodeError> = {}

      for (const [executionId, nodeError] of Object.entries(
        surfacedNodeErrors.value
      )) {
        const locatorId = executionIdToNodeLocatorId(
          useApp().rootGraphOrUndefined,
          executionId
        )
        if (locatorId) {
          map[locatorId] = nodeError
        }
      }

      return map
    }
  )

  /** Get node errors by locator ID. */
  const getNodeErrors = (
    nodeLocatorId: NodeLocatorId
  ): NodeError | undefined => {
    return nodeErrorsByLocatorId.value[nodeLocatorId]
  }

  /** Check if a specific slot has validation errors. */
  const slotHasError = (
    nodeLocatorId: NodeLocatorId,
    slotName: string
  ): boolean => {
    const nodeError = getNodeErrors(nodeLocatorId)
    if (!nodeError) return false

    return hasErrorForSlot(nodeError.errors, slotName)
  }

  /**
   * Whether a node is one of `executionIds` or contains one at any depth,
   * via every execution ID prefix of them.
   *
   * Example: "65:70:63" → Set { "65", "65:70", "65:70:63" }
   */
  function containsAny(executionIds: () => string[]) {
    const ancestorIds = computed(
      () => new Set(executionIds().flatMap(getAncestorExecutionIds))
    )
    return (node: LGraphNode): boolean => {
      const rootGraph = useApp().rootGraphOrUndefined
      if (!rootGraph) return false
      const execId = getExecutionIdByNode(rootGraph, node)
      return !!execId && ancestorIds.value.has(execId)
    }
  }

  /** True if the node has errors inside it at any nesting depth. */
  const isContainerWithInternalError = containsAny(
    () => allErrorExecutionIds.value
  )
  /** True if the node, or a node inside it, has warnings. */
  const hasNodeWarning = containsAny(() =>
    Object.keys(lastNodeWarnings.value ?? {})
  )

  useNodeErrorFlagSync(
    surfacedNodeErrors,
    missingModelStore,
    missingMediaStore,
    missingNodesStore
  )

  return {
    // Read-only state
    lastNodeErrors,
    lastExecutionError,
    lastPromptError,
    lastNodeWarnings,

    // Recording
    recordNodeErrors,
    recordSubmissionNodeErrors,
    surfaceNodeErrors,
    recordExecutionError,
    recordPromptError,
    recordNodeWarning,
    showNodeWarningsOfJob,
    pruneNodeWarnings,
    recordSubmissionRefusal,

    // Workflow scoping
    captureRunErrorKey,
    runErrorKey,
    moveRunErrors,
    setActiveGraph,

    // Clearing
    clearRunErrors,
    clearExecutionStartErrors,
    clearPromptError,
    removeNodeWarnings,
    retireResolvedMissingNodePromptError,
    retireResolvedMissingResourceErrors,

    // Overlay UI
    isErrorOverlayOpen,
    showExecutionError,
    showErrorOverlay,
    dismissErrorOverlay,

    // Derived state
    surfacedNodeErrors,
    hasExecutionError,
    hasPromptError,
    hasNodeError,
    errorClassification,
    blockingErrorNodeLocatorIds,
    hasMissingError,
    hasNonWarningIssue,
    hasAnyError,
    allErrorExecutionIds,
    lastExecutionErrorNodeId,
    lastExecutionErrorNodeLocatorId,
    activeGraphErrorNodeIds,

    // Added-node scan coordination
    beginAddedNodeErrorScan,
    hasPendingAddedNodeErrorScan,

    // Clearing (targeted)
    clearSimpleNodeErrors,
    clearWidgetRelatedErrors,

    // Missing model coordination (delegates to missingModelStore)
    surfaceMissingModels,

    // Missing media coordination (delegates to missingMediaStore)
    surfaceMissingMedia,

    // Lookup helpers
    getNodeErrors,
    slotHasError,
    isContainerWithInternalError,
    hasNodeWarning
  }
})
