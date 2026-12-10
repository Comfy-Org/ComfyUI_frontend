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

export const useExecutionErrorStore = defineStore('executionError', () => {
  const workflowStore = useWorkflowStore()
  const canvasStore = useCanvasStore()
  const missingModelStore = useMissingModelStore()
  const missingNodesStore = useMissingNodesErrorStore()
  const missingMediaStore = useMissingMediaStore()

  const runErrorsByWorkflow = ref(new Map<string, RunErrorState>())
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

  function updateRunErrors(patch: Partial<RunErrorState>, key: string | null) {
    if (key === null) return

    const next: RunErrorState = {
      absorbedValidationErrors: new WeakMap(),
      nodeErrors: null,
      nodeErrorsJobId: null,
      executionError: null,
      promptError: null,
      promptErrorRecordedAt: null,
      ...runErrorsByWorkflow.value.get(key),
      ...patch
    }

    if (!next.nodeErrors && !next.executionError && !next.promptError) {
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
    void pendingAddedNodeScanRevision.value
    return (pendingAddedNodeScans.get(rootGraph)?.get(executionId) ?? 0) > 0
  }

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

  function recordSubmissionRefusal(
    promptError: PromptError,
    key: string | null = activeRunErrorKey.value
  ) {
    updateRunErrors(
      { promptError, promptErrorRecordedAt: performance.now() },
      key
    )
  }

  function showErrorOverlay() {
    isErrorOverlayOpen.value = true
  }

  function dismissErrorOverlay() {
    isErrorOverlayOpen.value = false
  }

  function clearRunErrors() {
    if (activeRunErrorKey.value !== null) {
      runErrorsByWorkflow.value.delete(activeRunErrorKey.value)
    }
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

  function getRawClearTargets(
    executionId: NodeExecutionId,
    slotName: string
  ): SlotNodeErrorClearTarget[] {
    return [
      { executionId, slotName },
      ...getLiftedErrorSourceTargets(executionId, slotName)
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

  const hasAnyError = computed(
    () =>
      hasExecutionError.value ||
      hasPromptError.value ||
      hasNodeError.value ||
      hasMissingError.value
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

  const activeGraphErrorNodeIds = computed<Set<string>>(() => {
    const ids = new Set<string>()
    const rootGraph = useApp().rootGraphOrUndefined
    if (!rootGraph) return ids

    const activeGraph = canvasStore.currentGraph ?? rootGraph

    if (surfacedNodeErrors.value) {
      for (const executionId of Object.keys(surfacedNodeErrors.value)) {
        const graphNode = getNodeByExecutionId(rootGraph, executionId)
        if (graphNode?.graph === activeGraph) {
          ids.add(String(graphNode.id))
        }
      }
    }

    if (lastExecutionError.value) {
      const execNodeId = String(lastExecutionError.value.node_id)
      const graphNode = getNodeByExecutionId(rootGraph, execNodeId)
      if (graphNode?.graph === activeGraph) {
        ids.add(String(graphNode.id))
      }
    }

    return ids
  })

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

  const getNodeErrors = (
    nodeLocatorId: NodeLocatorId
  ): NodeError | undefined => {
    return nodeErrorsByLocatorId.value[nodeLocatorId]
  }

  const slotHasError = (
    nodeLocatorId: NodeLocatorId,
    slotName: string
  ): boolean => {
    const nodeError = getNodeErrors(nodeLocatorId)
    if (!nodeError) return false

    return hasErrorForSlot(nodeError.errors, slotName)
  }

  const errorAncestorExecutionIds = computed<Set<NodeExecutionId>>(() => {
    const ids = new Set<NodeExecutionId>()
    for (const executionId of allErrorExecutionIds.value) {
      for (const id of getAncestorExecutionIds(executionId)) {
        ids.add(id)
      }
    }
    return ids
  })

  function isContainerWithInternalError(node: LGraphNode): boolean {
    const rootGraph = useApp().rootGraphOrUndefined
    if (!rootGraph) return false
    const execId = getExecutionIdByNode(rootGraph, node)
    if (!execId) return false
    return errorAncestorExecutionIds.value.has(execId)
  }

  useNodeErrorFlagSync(
    surfacedNodeErrors,
    missingModelStore,
    missingMediaStore,
    missingNodesStore
  )

  return {
    lastNodeErrors,
    lastExecutionError,
    lastPromptError,

    recordNodeErrors,
    recordSubmissionNodeErrors,
    surfaceNodeErrors,
    recordExecutionError,
    recordPromptError,
    recordSubmissionRefusal,

    captureRunErrorKey,
    runErrorKey,
    moveRunErrors,
    setActiveGraph,

    clearRunErrors,
    clearExecutionStartErrors,
    clearPromptError,
    retireResolvedMissingNodePromptError,
    retireResolvedMissingResourceErrors,

    isErrorOverlayOpen,
    showExecutionError,
    showErrorOverlay,
    dismissErrorOverlay,

    surfacedNodeErrors,
    hasExecutionError,
    hasPromptError,
    hasNodeError,
    errorClassification,
    blockingErrorNodeLocatorIds,
    hasMissingError,
    hasAnyError,
    allErrorExecutionIds,
    lastExecutionErrorNodeId,
    lastExecutionErrorNodeLocatorId,
    activeGraphErrorNodeIds,

    beginAddedNodeErrorScan,
    hasPendingAddedNodeErrorScan,

    clearSimpleNodeErrors,
    clearWidgetRelatedErrors,

    surfaceMissingModels,

    surfaceMissingMedia,

    getNodeErrors,
    slotHasError,
    isContainerWithInternalError
  }
})
