import {
  validateComfyWorkflow,
  zComfyNode,
  zComfyWorkflow,
  zComfyWorkflow1,
  zDeclaredModelFile,
  zModelFile,
} from '@comfyorg/graph-model/workflowSchema'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { reportError } from '@comfyorg/telemetry/reportError'
import type {
  AgentTargetUnavailableCause,
  AgentWorkflowBindSource,
} from '@comfyorg/telemetry/types'
import { until } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, nextTick, onScopeDispose, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { z } from 'zod'

import { useToast } from '@/components/ui/toast/toastStore'
import { isCloud } from '@/platform/distribution/types'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import type { OpenWorkflowFailure } from '@/platform/workflow/management/services/workflowService'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { CloudWorkflowRecord } from '@/workbench/extensions/agent/services/agent/agentRestClient'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'
import type {
  WorkflowReferenceMetadata,
  WorkflowReferenceOption,
} from '@/workbench/extensions/agent/types/workflowReference'

import type {
  CloudWorkflowRow,
  useAgentWorkflowResolver,
} from './useAgentWorkflowResolver'

type RebuildCause = Extract<
  AgentTargetUnavailableCause,
  'restore_not_listed' | 'restore_out_of_sync'
>

type RestorationOutcome =
  | { outcome: 'open'; target: ComfyWorkflow | null; skipExactPath?: boolean }
  | {
      outcome: 'rebuild'
      row: CloudWorkflowRecord
      cause: RebuildCause
      startupTabRestoreSettled: boolean
    }
  | {
      outcome: 'deleted'
      cause: Exclude<AgentTargetUnavailableCause, 'workflow_deleted'>
      startupTabRestoreSettled: boolean
    }
  | { outcome: 'superseded' }

type RestorationSource = 'cached' | 'resolved' | 'rebuilt'

type ExactCheck = 'none' | 'binding' | 'recorded' | 'lookup'

interface WorkflowRestoration {
  ready: boolean
  committedWorkflowId: string | null
}

type ExactPathRestoration =
  | { outcome: 'continue'; target: ComfyWorkflow | null }
  | { outcome: 'complete'; restoration: WorkflowRestoration }

const STARTUP_TAB_RESTORE_TIMEOUT_MS = 15_000

const NOT_RESTORED: WorkflowRestoration = {
  ready: true,
  committedWorkflowId: null,
}
const RESTORE_ABANDONED: WorkflowRestoration = {
  ready: false,
  committedWorkflowId: null,
}

function restorationOutcomeFor(
  row: CloudWorkflowRow,
  target: ComfyWorkflow | null,
  startupTabRestoreSettled: boolean,
  targetFollowsSaveAs = false,
): RestorationOutcome {
  if (row === 'gone' && targetFollowsSaveAs)
    return { outcome: 'open', target, skipExactPath: true }
  if (row === 'gone')
    return {
      outcome: 'deleted',
      cause: 'restore_gone',
      startupTabRestoreSettled,
    }
  return {
    outcome: 'open',
    target,
    skipExactPath:
      target !== null && typeof row !== 'string' && row.latest_version < 1,
  }
}

interface WorkflowSelectionOptions {
  resolver: ReturnType<typeof useAgentWorkflowResolver>
  warnWorkflowUnavailable: () => void
  warnRestoreFailed: () => void
  onTargetBound?: (
    workflowId: string,
    previousWorkflowId: string | null,
    source: Extract<AgentWorkflowBindSource, 'restored'>,
  ) => void
}

const zSparseAgentNode = zComfyNode.extend({
  flags: zComfyNode.shape.flags.default({}),
  order: zComfyNode.shape.order.default(0),
  mode: zComfyNode.shape.mode.default(0),
  properties: zComfyNode.shape.properties.default({}),
})
const zSparseAgentWorkflow = zComfyWorkflow.extend({
  nodes: z.array(zSparseAgentNode),
})
const zSparseAgentWorkflow1 = zComfyWorkflow1.extend({
  nodes: z.array(zSparseAgentNode),
})

type DraftRecord = Record<string, unknown>

function isDraftRecord(value: unknown): value is DraftRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function records(value: unknown): DraftRecord[] {
  return Array.isArray(value) ? value.filter(isDraftRecord) : []
}

function draftGraphs(graph: unknown): DraftRecord[] {
  if (!isDraftRecord(graph)) return []
  const definitions = graph.definitions
  const subgraphs = isDraftRecord(definitions) ? definitions.subgraphs : []
  return [graph, ...records(subgraphs).flatMap(draftGraphs)]
}

function modelHolders(graph: unknown): DraftRecord[] {
  return draftGraphs(graph).flatMap((g) => [
    g,
    ...records(g.nodes).flatMap((node) =>
      isDraftRecord(node.properties) ? [node.properties] : [],
    ),
  ])
}

const zModelFiles = z.array(zModelFile)
const zSparseModelFiles = z.array(
  z.union([
    zModelFile,
    zDeclaredModelFile.passthrough().refine((model) => model.url === undefined),
  ]),
)
const SPARSE_NODE_DEFAULTS = {
  flags: () => ({}),
  order: () => 0,
  mode: () => 0,
  properties: () => ({}),
} as const

function fillSparseNodes(draft: DraftRecord): void {
  for (const graph of draftGraphs(draft)) {
    const nodes = records(graph.nodes)
    for (const node of nodes)
      for (const [key, value] of Object.entries(SPARSE_NODE_DEFAULTS))
        if (node[key] === undefined) node[key] = value()
    const slots = [graph.inputs, graph.outputs]
      .concat(
        [...nodes, ...records(graph.subgraphs)].flatMap((holder) => [
          holder.inputs,
          holder.outputs,
        ]),
      )
      .flatMap(records)
    for (const slot of slots)
      if (slot.slot_index === null) delete slot.slot_index
  }
}

function integerFromString(value: unknown): unknown {
  if (typeof value !== 'string' || !/^-?\d+$/.test(value)) return value
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) ? parsed : value
}

function isEmptyLinkTuple(link: unknown): boolean {
  return Array.isArray(link) && link.length > 0 && link.every((v) => v === null)
}

const GRAPH_STATE_COUNTERS = [
  'lastGroupId',
  'lastNodeId',
  'lastLinkId',
  'lastRerouteId',
] as const

function integerFieldsFromStrings(
  holder: DraftRecord,
  keys: readonly string[],
): void {
  for (const key of keys)
    if (holder[key] !== undefined) holder[key] = integerFromString(holder[key])
}

function fillStringifiedCounters(draft: DraftRecord): void {
  for (const graph of draftGraphs(draft)) {
    for (const group of records(graph.groups))
      integerFieldsFromStrings(group, ['id'])
    if (isDraftRecord(graph.state))
      integerFieldsFromStrings(graph.state, GRAPH_STATE_COUNTERS)
    if (Array.isArray(graph.links))
      graph.links = graph.links.filter((link) => !isEmptyLinkTuple(link))
  }
}

function setAsideDeclaredModels(draft: DraftRecord): Map<number, unknown[]> {
  const declaredModels = new Map<number, unknown[]>()
  modelHolders(draft).forEach((holder, index) => {
    if (zModelFiles.safeParse(holder.models).success) return
    const declared = zSparseModelFiles.safeParse(holder.models)
    if (!declared.success) return
    declaredModels.set(index, declared.data)
    delete holder.models
  })
  return declaredModels
}

const zGuid = z.guid()
const GUID_STAND_IN = '00000000-0000-4000-8000-000000000000'

function subgraphSlots(draft: unknown): DraftRecord[] {
  return draftGraphs(draft)
    .flatMap((graph, index) => [
      ...(index === 0 ? [] : [graph]),
      ...records(graph.subgraphs),
    ])
    .flatMap((holder) => [holder.inputs, holder.outputs].flatMap(records))
}

function setAsideSubgraphSlotIds(draft: DraftRecord): Map<number, string> {
  const slotIds = new Map<number, string>()
  subgraphSlots(draft).forEach((slot, index) => {
    if (typeof slot.id !== 'string' || slot.id === '') return
    if (zGuid.safeParse(slot.id).success) return
    slotIds.set(index, slot.id)
    slot.id = GUID_STAND_IN
  })
  return slotIds
}

function parseSparseAgentDraft(content: DraftRecord): ComfyWorkflowJSON | null {
  const draft = structuredClone(content)
  fillSparseNodes(draft)
  fillStringifiedCounters(draft)
  const declaredModels = setAsideDeclaredModels(draft)
  const slotIds = setAsideSubgraphSlotIds(draft)
  if (typeof draft.id === 'string' && !zGuid.safeParse(draft.id).success)
    delete draft.id
  const parsed = (
    draft.version === 1 ? zSparseAgentWorkflow1 : zSparseAgentWorkflow
  ).safeParse(draft)
  if (!parsed.success) return null
  modelHolders(parsed.data).forEach((holder, index) => {
    const models = declaredModels.get(index)
    if (models !== undefined) holder.models = models
  })
  subgraphSlots(parsed.data).forEach((slot, index) => {
    const id = slotIds.get(index)
    if (id !== undefined) slot.id = id
  })
  return parsed.data
}

export function useAgentWorkflowSelection({
  resolver,
  warnWorkflowUnavailable,
  warnRestoreFailed,
  onTargetBound,
}: WorkflowSelectionOptions) {
  const workflowStore = useWorkflowStore()
  const workflowService = useWorkflowService()
  const bindingStore = useAgentWorkflowTabBindingStore()
  const panelStore = useAgentPanelStore()
  const { selectedWorkflow: selectedTarget, canRestoreWorkflow } =
    storeToRefs(panelStore)
  const composerStore = useAgentComposerStore()
  const { workflowReferences } = storeToRefs(composerStore)
  const { t } = useI18n()
  const toast = useToast()
  const {
    refreshCloudWorkflowIds,
    ownCloudIdFor,
    lookUpSavedCloudId,
    cloudWorkflowName,
    nextSaveFilename,
    chatWorkflowFor,
    cachedOpenWorkflowFor,
    storedWorkflowFor,
    savedWorkflowAtPath,
    storedWorkflowByCloudPath,
    cloudListingOmits,
    cloudWorkflowRow,
    serverWorkflowContent,
  } = resolver
  const editableWorkflowId = computed(() =>
    selectedTarget.value ? ownCloudIdFor(selectedTarget.value) : undefined,
  )
  let composerContextGeneration = 0

  const savingReferenceDraftKey = ref<string | null>(null)
  let restorationGeneration = 0

  function commitWorkflowTarget(
    workflow: ComfyWorkflow,
    workflowId: string,
    source: Extract<AgentWorkflowBindSource, 'restored'>,
    previousWorkflowId: string | null = editableWorkflowId.value ?? null,
  ): void {
    bindingStore.bind(workflowId, workflow.path)
    panelStore.setWorkflowTarget(workflow)
    composerStore.removeWorkflowReference(workflowId)
    if (workflowId !== previousWorkflowId)
      onTargetBound?.(workflowId, previousWorkflowId, source)
  }

  async function prepareWorkflowSelection(
    tab: ComfyWorkflow,
    isCurrent: () => boolean,
  ): Promise<string | undefined> {
    function fail(detail?: string): undefined {
      if (isCurrent()) warnWorkflowSelectionFailed(detail)
      return undefined
    }
    const needsSave = () => tab.isTemporary && ownCloudIdFor(tab) === undefined
    try {
      if (needsSave()) {
        if (!(await refreshCloudWorkflowIds())) return fail()
        if (!isCurrent()) return
        if (!tab.isLoaded) {
          await workflowService.loadWorkflowInBackground(tab)
          if (!isCurrent()) return
        }
        if (needsSave()) {
          const filename = nextSaveFilename(tab)
          if (!(await workflowService.saveWorkflowAs(tab, { filename })))
            return fail()
        }
      }
      if (!isCurrent()) return
      let workflowId = ownCloudIdFor(tab)
      if (workflowId === undefined) {
        if (!(await refreshCloudWorkflowIds())) return fail()
        if (!isCurrent()) return
        workflowId = ownCloudIdFor(tab) ?? (await lookUpSavedCloudId(tab))
        if (!isCurrent()) return
      }
      if (workflowId === undefined) warnWorkflowUnavailable()
      return workflowId
    } catch (error) {
      return fail(error instanceof Error ? error.message : undefined)
    }
  }

  function warnWorkflowSelectionFailed(
    detail = t('shareWorkflow.saveFailedDescription'),
  ): void {
    toast.warning(t('shareWorkflow.saveFailedTitle'), { description: detail })
  }

  function savingReferenceFor(draftKey: string): boolean {
    return savingReferenceDraftKey.value === draftKey
  }

  function rekeySavingReference(from: string, to: string): void {
    if (savingReferenceDraftKey.value === from)
      savingReferenceDraftKey.value = to
  }

  /**
   * A Save As copy carries its source's chat under the source's ID until it is
   * confirmed. Rebinding its path to its own ID would drop that record.
   */
  function carriesSourceChat(tab: ComfyWorkflow, workflowId: string): boolean {
    const carried = bindingStore.workflowIdFor(tab.path)
    return (
      carried !== undefined &&
      carried !== workflowId &&
      bindingStore.followsSaveAs(carried)
    )
  }

  async function onSelectWorkflowReference(
    option: WorkflowReferenceOption,
    draftKey: string,
  ): Promise<WorkflowReferenceMetadata | undefined> {
    if (option.id !== undefined) {
      if (
        option.id === editableWorkflowId.value ||
        workflowReferences.value.some(({ id }) => id === option.id)
      )
        return undefined
      return option
    }
    if (savingReferenceDraftKey.value !== null) return undefined
    const tab = workflowStore.getWorkflowByPath(option.tabPath)
    if (!tab || !workflowStore.openWorkflows.includes(tab)) return undefined
    savingReferenceDraftKey.value = draftKey
    const generation = composerContextGeneration
    const isCurrent = () =>
      generation === composerContextGeneration &&
      workflowStore.openWorkflows.includes(tab)
    try {
      const workflowId = await prepareWorkflowSelection(tab, isCurrent)
      if (workflowId === undefined || !isCurrent()) return undefined
      if (
        workflowId === editableWorkflowId.value ||
        workflowReferences.value.some(({ id }) => id === workflowId)
      )
        return undefined
      if (!carriesSourceChat(tab, workflowId))
        bindingStore.bind(workflowId, tab.path)
      return {
        id: workflowId,
        name: cloudWorkflowName(tab),
      }
    } catch (error) {
      if (isCurrent())
        warnWorkflowSelectionFailed(
          error instanceof Error ? error.message : undefined,
        )
      return undefined
    } finally {
      savingReferenceDraftKey.value = null
    }
  }

  function onRequestWorkflowReferences(): void {
    if (savingReferenceDraftKey.value === null) void refreshCloudWorkflowIds()
  }

  async function resolveRestorationTarget(
    workflowId: string,
    isCurrent: () => boolean,
  ): Promise<RestorationOutcome> {
    const listed = await refreshCloudWorkflowIds()
    if (!isCurrent()) return { outcome: 'superseded' }
    let target = localOwnerFor(workflowId)
    if (target === null) {
      if (!(await startupTabsRestored(isCurrent)))
        return { outcome: 'superseded' }
      target = localOwnerFor(workflowId)
    }
    const startupTabRestoreSettled = workflowStore.tabsRestored
    if (!listed || !cloudListingOmits(workflowId))
      return { outcome: 'open', target }
    if (target === null)
      return resolveUnownedTarget(
        workflowId,
        isCurrent,
        startupTabRestoreSettled,
      )
    const row = await cloudWorkflowRow(workflowId)
    if (!isCurrent()) return { outcome: 'superseded' }
    const owner = localOwnerFor(workflowId)
    return restorationOutcomeFor(
      row,
      owner,
      startupTabRestoreSettled,
      followsSaveAsCopy(workflowId, owner),
    )
  }

  async function resolveUnownedTarget(
    workflowId: string,
    isCurrent: () => boolean,
    startupTabRestoreSettled: boolean,
  ): Promise<RestorationOutcome> {
    const row = await cloudWorkflowRow(workflowId)
    if (!isCurrent()) return { outcome: 'superseded' }
    const owner = localOwnerFor(workflowId)
    if (owner !== null || row === 'gone')
      return restorationOutcomeFor(
        row,
        owner,
        startupTabRestoreSettled,
        followsSaveAsCopy(workflowId, owner),
      )
    if (typeof row === 'string')
      return {
        outcome: 'deleted',
        cause: 'restore_not_listed',
        startupTabRestoreSettled,
      }
    return {
      outcome: 'rebuild',
      row,
      cause: 'restore_not_listed',
      startupTabRestoreSettled,
    }
  }

  function localOwnerFor(workflowId: string): ComfyWorkflow | null {
    return chatWorkflowFor(workflowId) ?? storedWorkflowFor(workflowId)
  }

  function followsSaveAsCopy(
    workflowId: string,
    target: ComfyWorkflow | null,
  ): boolean {
    return (
      target !== null &&
      bindingStore.followsSaveAs(workflowId) &&
      bindingStore.tabPathFor(workflowId) === target.path
    )
  }

  // The sidebar-path lookup is Cloud-only; the Desktop/Local host answers 404.
  // There the exact check is the binding: `tabPathFor` returns the path only
  // while the tab at it holds the bound document. Name-only matches never pass.
  function boundLocally(
    workflowId: string,
    target: ComfyWorkflow | null,
  ): boolean {
    return (
      !isCloud &&
      target !== null &&
      bindingStore.tabPathFor(workflowId) === target.path
    )
  }

  function exactCheckFor(
    workflowId: string,
    target: ComfyWorkflow | null,
    skipExactPath: boolean,
    wasClosed: boolean,
  ): ExactCheck {
    if (wasClosed) return 'recorded'
    if (boundLocally(workflowId, target) && !target?.isTemporary)
      return 'binding'
    if (
      skipExactPath ||
      target?.isTemporary ||
      followsSaveAsCopy(workflowId, target)
    )
      return 'none'
    return 'lookup'
  }

  function keptDocumentOnLoad(
    exactCheck: ExactCheck,
    workflowId: string,
    target: ComfyWorkflow,
  ): boolean {
    if (exactCheck === 'binding') return boundLocally(workflowId, target)
    if (exactCheck === 'recorded')
      return bindingStore.holdsRecordedDocument(workflowId, target)
    return true
  }

  async function startupTabsRestored(
    isCurrent: () => boolean,
  ): Promise<boolean> {
    if (!workflowStore.tabsRestored) {
      await until(() => workflowStore.tabsRestored).toBe(true, {
        timeout: STARTUP_TAB_RESTORE_TIMEOUT_MS,
        throwOnTimeout: false,
      })
      await nextTick()
    }
    return isCurrent()
  }

  async function onWorkflowRestored(
    workflowId: string | undefined,
    isSessionCurrent: () => boolean,
  ): Promise<WorkflowRestoration> {
    if (!isSessionCurrent()) return RESTORE_ABANDONED
    if (!canRestoreWorkflow.value) return NOT_RESTORED
    const generation = ++restorationGeneration
    const isCurrent = () =>
      generation === restorationGeneration &&
      isSessionCurrent() &&
      canRestoreWorkflow.value
    if (workflowId === undefined) return NOT_RESTORED
    const cached = cachedOpenWorkflowFor(workflowId)
    if (cached !== null)
      return openRestoredWorkflow(cached, workflowId, isCurrent, 'cached')
    const resolved = await resolveRestorationTarget(workflowId, isCurrent)
    if (resolved.outcome === 'superseded' || !isCurrent())
      return RESTORE_ABANDONED
    if (resolved.outcome === 'deleted') {
      panelStore.markWorkflowTargetUnavailable({
        cause: resolved.cause,
        workflow_id: workflowId,
        startup_tab_restore_settled: resolved.startupTabRestoreSettled,
      })
      return NOT_RESTORED
    }
    if (resolved.outcome === 'rebuild')
      return rebuildFromServer(
        resolved.row,
        isCurrent,
        resolved.cause,
        resolved.startupTabRestoreSettled,
      )
    return openRestoredWorkflow(
      resolved.target,
      workflowId,
      isCurrent,
      'resolved',
      resolved.skipExactPath,
    )
  }

  async function openRestoredWorkflow(
    target: ComfyWorkflow | null,
    workflowId: string,
    isCurrent: () => boolean,
    source: RestorationSource,
    skipExactPath = false,
    wasClosed = false,
  ): Promise<WorkflowRestoration> {
    try {
      const exactCheck = exactCheckFor(
        workflowId,
        target,
        skipExactPath,
        wasClosed,
      )
      if (exactCheck === 'lookup') {
        const exact = await exactPathRestoration(workflowId, isCurrent, source)
        if (exact.outcome === 'complete') return exact.restoration
        target = exact.target
      }
      if (target === null) {
        panelStore.setWorkflowTarget(null)
        failRestore(
          workflowId,
          new Error('No saved workflow resolves to the chat target'),
          { source },
        )
        return RESTORE_ABANDONED
      }
      const failure: { reason?: OpenWorkflowFailure } = {}
      const opened = await workflowService.openWorkflow(target, {
        isCurrent,
        failure,
      })
      if (!isCurrent()) return RESTORE_ABANDONED
      if (!opened) {
        panelStore.setWorkflowTarget(null)
        if (failure.reason === 'unreadable') return NOT_RESTORED
        failRestore(
          workflowId,
          new Error('The chat target workflow did not open'),
          { source, openFailure: failure.reason ?? 'unknown' },
        )
        return RESTORE_ABANDONED
      }
      if (!keptDocumentOnLoad(exactCheck, workflowId, target)) {
        panelStore.markWorkflowTargetUnavailable({
          cause: 'restore_gone',
          workflow_id: workflowId,
          startup_tab_restore_settled: workflowStore.tabsRestored,
        })
        return NOT_RESTORED
      }
      commitWorkflowTarget(target, workflowId, 'restored')
      return { ready: true, committedWorkflowId: workflowId }
    } catch (error) {
      if (!isCurrent()) return RESTORE_ABANDONED
      failRestore(workflowId, error, { source })
      return RESTORE_ABANDONED
    }
  }

  async function exactPathRestoration(
    workflowId: string,
    isCurrent: () => boolean,
    source: RestorationSource,
  ): Promise<ExactPathRestoration> {
    const exact = await storedWorkflowByCloudPath(workflowId)
    if (!isCurrent())
      return { outcome: 'complete', restoration: RESTORE_ABANDONED }
    if (exact.outcome === 'gone') {
      panelStore.markWorkflowTargetUnavailable({
        cause: 'restore_gone',
        workflow_id: workflowId,
        startup_tab_restore_settled: workflowStore.tabsRestored,
      })
      return { outcome: 'complete', restoration: NOT_RESTORED }
    }
    if (exact.outcome === 'out_of_sync')
      return {
        outcome: 'complete',
        restoration: await restoreOutOfSync(workflowId, isCurrent),
      }
    if (exact.outcome === 'failed') {
      panelStore.setWorkflowTarget(null)
      failRestore(workflowId, exact.cause, { source })
      return { outcome: 'complete', restoration: RESTORE_ABANDONED }
    }
    if (exact.workflow !== null)
      return { outcome: 'continue', target: exact.workflow }
    await workflowStore.syncWorkflows()
    if (!isCurrent())
      return { outcome: 'complete', restoration: RESTORE_ABANDONED }
    return {
      outcome: 'continue',
      target: savedWorkflowAtPath(exact.path),
    }
  }

  async function restoreOutOfSync(
    workflowId: string,
    isCurrent: () => boolean,
  ): Promise<WorkflowRestoration> {
    const startupTabRestoreSettled = workflowStore.tabsRestored
    const row = await cloudWorkflowRow(workflowId)
    if (!isCurrent()) return RESTORE_ABANDONED
    if (typeof row !== 'string')
      return rebuildFromServer(
        row,
        isCurrent,
        'restore_out_of_sync',
        startupTabRestoreSettled,
      )
    panelStore.markWorkflowTargetUnavailable({
      cause: row === 'gone' ? 'restore_gone' : 'restore_out_of_sync',
      workflow_id: workflowId,
      startup_tab_restore_settled: startupTabRestoreSettled,
    })
    return NOT_RESTORED
  }

  async function reopenClosedFile(
    row: CloudWorkflowRecord,
    isCurrent: () => boolean,
  ): Promise<WorkflowRestoration | null> {
    if (row.latest_version >= 1) return null
    const closed = await bindingStore.closedFileFor(row.id)
    if (!isCurrent()) return RESTORE_ABANDONED
    if (closed.outcome === 'none') return null
    if (closed.outcome === 'found')
      return openRestoredWorkflow(
        closed.file,
        row.id,
        isCurrent,
        'resolved',
        true,
        true,
      )
    panelStore.setWorkflowTarget(null)
    failRestore(row.id, closed.cause, { source: 'resolved' })
    return RESTORE_ABANDONED
  }

  async function rebuildFromServer(
    row: CloudWorkflowRecord,
    isCurrent: () => boolean,
    cause: RebuildCause,
    startupTabRestoreSettled: boolean,
  ): Promise<WorkflowRestoration> {
    const reopened = await reopenClosedFile(row, isCurrent)
    if (reopened !== null) return reopened
    const server = await serverWorkflowContent(row)
    if (!isCurrent()) return RESTORE_ABANDONED
    const owner = localOwnerFor(row.id)
    if (owner !== null && (owner.isTemporary || row.latest_version < 1))
      return openRestoredWorkflow(
        owner,
        row.id,
        isCurrent,
        'resolved',
        row.latest_version < 1,
      )
    if (server.outcome === 'failed') {
      panelStore.setWorkflowTarget(null)
      warnRestoreFailed()
      return RESTORE_ABANDONED
    }
    const graph =
      server.outcome === 'none'
        ? null
        : await loadableServerWorkflow(server.content, row.id)
    if (!isCurrent()) return RESTORE_ABANDONED
    if (graph === null) {
      panelStore.markWorkflowTargetUnavailable({
        cause,
        workflow_id: row.id,
        startup_tab_restore_settled: startupTabRestoreSettled,
      })
      return NOT_RESTORED
    }
    const known = new Set(workflowStore.workflows)
    const draft = workflowStore.createTemporary(
      row.name === undefined ? undefined : `${row.name}.json`,
      graph,
    )
    const restoration = await openRestoredWorkflow(
      draft,
      row.id,
      isCurrent,
      'rebuilt',
    )
    if (restoration.committedWorkflowId === null && !known.has(draft))
      await workflowStore.closeWorkflow(draft)
    return restoration
  }

  async function loadableServerWorkflow(
    content: Record<string, unknown>,
    workflowId: string,
  ): Promise<ComfyWorkflowJSON | null> {
    let schemaMismatch = ''
    const strict = await validateComfyWorkflow(content, (detail) => {
      schemaMismatch = detail
    })
    if (strict) return strict
    const sparse = parseSparseAgentDraft(content)
    if (sparse) return sparse
    reportError(new Error('The server copy of the chat workflow is invalid'), {
      surface: 'agent',
      errorType: 'agent_workflow_rebuild_invalid',
      context: { workflowId, validationError: schemaMismatch },
    })
    return null
  }

  function failRestore(
    workflowId: string,
    cause: unknown,
    tags: {
      source: RestorationSource
      openFailure?: OpenWorkflowFailure | 'unknown'
    },
  ): void {
    reportError(cause, {
      surface: 'agent',
      errorType: 'agent_workflow_restore_failed',
      tags,
      context: { workflowId },
    })
    warnRestoreFailed()
  }

  function adoptTarget(workflow: ComfyWorkflow, workflowId: string): void {
    commitWorkflowTarget(workflow, workflowId, 'restored')
  }

  function cancelSelection(): void {
    ++composerContextGeneration
    ++restorationGeneration
  }
  onScopeDispose(cancelSelection)

  return {
    savingReferenceFor,
    rekeySavingReference,
    selectReference: onSelectWorkflowReference,
    restoreTarget: onWorkflowRestored,
    adoptTarget,
    requestReferences: onRequestWorkflowReferences,
    cancelSelection,
  }
}
