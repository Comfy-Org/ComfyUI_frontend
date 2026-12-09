import { ref } from 'vue'

import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { PromptBuildHooks } from '@/utils/executionUtil'

import { getExtensionNodeId, peekExtensionNodeId } from './nodeIdentity'
import type {
  NodeOverlaySnapshot,
  RegisteredWidgetType,
  ResolvedMenuAction
} from './registries'
import type { ExtensionRuntime } from './runtime'
import { slotRefFromSlot } from './slotRef'
import type {
  AssetMetadata,
  CompletionItem,
  CompletionQuery,
  ConnectionCandidate,
  DocumentUid,
  EphemeralPresentWriter,
  EphemeralPreviewItem,
  ExecutionStartEvent,
  JsonValue,
  MenuContext,
  MenuTarget,
  MergedNodePresentation,
  NodeBadgeSpec,
  NodeId,
  PackId,
  PromptPipelineAbort,
  PromptPipelineResult,
  TextCommandEdit,
  TextCommandInput,
  Unsubscribe
} from './types'

let activeRuntime: ExtensionRuntime | undefined
let detachRegistry: (() => void) | undefined
let detachOverlay: (() => void) | undefined
let detachPresentation: (() => void) | undefined

/** Reactive version counter incremented when extension providers change. */
export const extRegistryVersion = ref(0)

/** Reactive version counter incremented when node status or progress overlays change. */
export const extOverlayVersion = ref(0)

/** Reactive version counter incremented when declarative presentation or badge tray changes. */
export const extPresentationVersion = ref(0)

/** Computes the canonical `DocumentUid` for a root graph ID. */
export function documentUidForGraphId(graphId: string): DocumentUid {
  return `doc:${graphId}` as DocumentUid
}

/** Binds or clears the lazily loaded active extension runtime. */
export function setActiveExtensionRuntime(
  runtime: ExtensionRuntime | undefined
): void {
  detachRegistry?.()
  detachOverlay?.()
  detachPresentation?.()
  detachRegistry = undefined
  detachOverlay = undefined
  detachPresentation = undefined
  activeRuntime = runtime
  if (runtime) {
    detachRegistry = runtime.registries.onRegistryChange(() => {
      extRegistryVersion.value += 1
    })
    detachOverlay = runtime.registries.onOverlayChange(() => {
      extOverlayVersion.value += 1
    })
    detachPresentation = runtime.presentation.onChange(() => {
      extPresentationVersion.value += 1
    })
  }
  extRegistryVersion.value += 1
  extOverlayVersion.value += 1
  extPresentationVersion.value += 1
}

export function hasExtCompletionProviders(): boolean {
  void extRegistryVersion.value
  return activeRuntime?.registries.hasCompletionProviders() ?? false
}

export async function queryExtCompletions(
  query: CompletionQuery,
  options?: { readonly inputType?: string; readonly signal?: AbortSignal }
): Promise<readonly CompletionItem[]> {
  if (!activeRuntime) return []
  return activeRuntime.registries.queryCompletions(query, options)
}

export function executeExtTextCommand(
  keybinding: string,
  input: TextCommandInput,
  options?: { readonly inputType?: string }
): TextCommandEdit | undefined {
  if (!activeRuntime) return undefined
  return activeRuntime.registries.executeTextCommand(keybinding, input, options)
}

export function hasExtAssetMetadataProviders(): boolean {
  void extRegistryVersion.value
  return activeRuntime?.registries.hasAssetMetadataProviders() ?? false
}

export async function resolveExtAssetMetadata(
  folder: string,
  filename: string,
  signal?: AbortSignal
): Promise<AssetMetadata | undefined> {
  if (!activeRuntime) return undefined
  return activeRuntime.registries.resolveAssetMetadata(folder, filename, signal)
}

export function getExtWidgetType(
  type: string
): RegisteredWidgetType | undefined {
  void extRegistryVersion.value
  return activeRuntime?.registries.getWidgetType(type)
}

export function listExtAttachedWidgets(nodeType: string) {
  void extRegistryVersion.value
  return activeRuntime?.registries.listAttachedWidgets(nodeType) ?? []
}

export function getExtCustomTypeColor(slotType: string): string | undefined {
  void extRegistryVersion.value
  return activeRuntime?.registries.getCustomTypeColor(slotType)
}

export function listExtCustomTypeColors(): Readonly<Record<string, string>> {
  void extRegistryVersion.value
  return activeRuntime?.registries.listCustomTypeColors() ?? {}
}

export function getExtNodeOverlayForNode(
  graph: LGraph,
  node: LGraphNode
): NodeOverlaySnapshot | undefined {
  void extOverlayVersion.value
  if (!activeRuntime) return undefined
  const extNodeId = peekExtensionNodeId(graph, node)
  if (!extNodeId) return undefined
  return activeRuntime.registries.getNodeOverlay(
    documentUidForGraphId(graph.rootGraph.id),
    extNodeId
  )
}

export function evaluateExtNodePresentationForNode(
  graph: LGraph,
  node: LGraphNode,
  owningPackId?: PackId
): MergedNodePresentation | undefined {
  void extPresentationVersion.value
  if (!activeRuntime) return undefined
  const doc = activeRuntime.getActiveDocumentReader()
  if (!doc) return undefined
  const extNodeId = peekExtensionNodeId(graph, node)
  if (!extNodeId) return undefined
  const record = doc.getNode(extNodeId)
  if (!record) return undefined
  return activeRuntime.presentation.evaluateNode(record, { owningPackId })
}

export function getExtNodeBadgesForNode(
  graph: LGraph,
  node: LGraphNode
): readonly (NodeBadgeSpec & { readonly packId: PackId })[] {
  void extPresentationVersion.value
  if (!activeRuntime) return []
  const extNodeId = peekExtensionNodeId(graph, node)
  if (!extNodeId) return []
  const docUid = documentUidForGraphId(graph.rootGraph.id)
  const trayBadges = activeRuntime.presentation.getNodeBadges(docUid, extNodeId)
  const doc = activeRuntime.getActiveDocumentReader()
  const record = doc?.getNode(extNodeId)
  const ruleBadges = record
    ? activeRuntime.presentation.evaluateNode(record).badges
    : []
  if (trayBadges.length === 0 && ruleBadges.length === 0) return []
  return [...ruleBadges, ...trayBadges]
}

export function dispatchExtNodeDoubleClick(
  graph: LGraph,
  node: LGraphNode
): void {
  if (!activeRuntime) return
  const doc = activeRuntime.getActiveDocumentReader()
  if (!doc) return
  const extNodeId = getExtensionNodeId(graph, node)
  activeRuntime.registries.dispatchNodeDoubleClick(doc, extNodeId)
}

export function getExtNodePreviewsForNode(
  graph: LGraph,
  node: LGraphNode
): readonly EphemeralPreviewItem[] {
  void extPresentationVersion.value
  if (!activeRuntime) return []
  const extNodeId = peekExtensionNodeId(graph, node)
  if (!extNodeId) return []
  return activeRuntime.presentation.getNodePreviews(
    documentUidForGraphId(graph.rootGraph.id),
    extNodeId
  )
}

export function normalizeExtWidgetValue(
  graph: LGraph,
  node: LGraphNode,
  widgetName: string,
  value: JsonValue
): JsonValue {
  if (!activeRuntime || !activeRuntime.registries.hasWidgetNormalizers()) {
    return value
  }
  const doc = activeRuntime.getActiveDocumentReader()
  if (!doc) return value
  return activeRuntime.registries.normalizeWidgetValue({
    doc,
    nodeId: getExtensionNodeId(graph, node),
    nodeType: node.type,
    widgetName,
    value
  })
}

export function evaluateExtConnectionRules(
  graph: LGraph,
  outputNode: LGraphNode,
  outputIndex: number,
  inputNode: LGraphNode,
  inputIndex: number
): boolean {
  if (!activeRuntime || !activeRuntime.registries.hasConnectionRules()) {
    return true
  }
  const doc = activeRuntime.getActiveDocumentReader()
  if (!doc) return true
  const sourceId = getExtensionNodeId(graph, outputNode)
  const targetId = getExtensionNodeId(graph, inputNode)
  const sourceRecord = doc.getNode(sourceId)
  const targetRecord = doc.getNode(targetId)
  const sourceSlot = sourceRecord?.outputs[outputIndex]
  const targetSlot = targetRecord?.inputs[inputIndex]
  if (!sourceRecord || !targetRecord || !sourceSlot || !targetSlot) return true
  const candidate: ConnectionCandidate = {
    doc,
    source: {
      nodeId: sourceId,
      type: sourceRecord.type,
      slot: slotRefFromSlot(sourceRecord.outputs, sourceSlot),
      slotType: sourceSlot.type
    },
    target: {
      nodeId: targetId,
      type: targetRecord.type,
      slot: slotRefFromSlot(targetRecord.inputs, targetSlot),
      slotType: targetSlot.type
    }
  }
  return activeRuntime.registries.evaluateConnectionRules(candidate)
}

export function canExtDropOnNode(
  node: LGraphNode,
  files: readonly { readonly name?: string; readonly type: string }[]
): boolean {
  if (!activeRuntime || files.length === 0) return false
  return files.some((file) =>
    activeRuntime!.registries.canDropOnNode(node.type, file)
  )
}

export async function handleExtNodeDrop(
  graph: LGraph,
  node: LGraphNode,
  file: File
): Promise<boolean> {
  if (!activeRuntime) return false
  const doc = activeRuntime.getActiveDocumentReader()
  if (!doc) return false
  return activeRuntime.registries.dispatchNodeDrop(
    doc,
    getExtensionNodeId(graph, node),
    node.type,
    file
  )
}

export async function tryExtImportWorkflow(
  file: File
): Promise<
  | { readonly workflow: Record<string, unknown> | string }
  | { readonly prompt: Record<string, unknown> | string }
  | undefined
> {
  if (!activeRuntime || !activeRuntime.registries.hasImporters()) {
    return undefined
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  return activeRuntime.registries.runWorkflowImporters(bytes, {
    name: file.name,
    type: file.type
  })
}

export function resolveExtLegacyVirtualNode(
  graph: LGraph,
  node: LGraphNode
): {
  readonly omitFromPrompt: boolean
  readonly overrides: Readonly<Record<string, JsonValue>>
} {
  if (
    !activeRuntime ||
    !activeRuntime.promptPipeline.hasLegacyVirtualResolvers()
  ) {
    return { omitFromPrompt: false, overrides: {} }
  }
  const doc = activeRuntime.getActiveDocumentReader()
  if (!doc) return { omitFromPrompt: false, overrides: {} }
  const record = doc.getNode(getExtensionNodeId(graph, node))
  if (!record) return { omitFromPrompt: false, overrides: {} }
  return activeRuntime.promptPipeline.resolveLegacyVirtualNode(doc, record)
}

export async function runExtPromptWidgetTransforms(
  graph: LGraph,
  node: LGraphNode,
  widgetName: string,
  value: JsonValue,
  signal?: AbortSignal
): Promise<PromptPipelineResult | PromptPipelineAbort> {
  if (!activeRuntime || !activeRuntime.promptPipeline.hasTransforms()) {
    return { ok: true, value }
  }
  const doc = activeRuntime.getActiveDocumentReader()
  if (!doc) return { ok: true, value }
  const record = doc.getNode(getExtensionNodeId(graph, node))
  const widgetRecord = record?.widgets.find((w) => w.name === widgetName)
  if (!record || !widgetRecord) return { ok: true, value }
  const controller = signal ? undefined : new AbortController()
  const effectiveSignal = signal ?? controller!.signal
  const docUid = documentUidForGraphId(graph.rootGraph.id)
  return activeRuntime.promptPipeline.runWidgetTransforms(
    {
      doc,
      node: record,
      widget: widgetRecord,
      widgetMeta: {},
      value
    },
    (packId) =>
      activeRuntime!.createPromptTransformContext(
        packId,
        docUid,
        effectiveSignal
      )
  )
}

/** The prompt stages a prompt build asks of the extension API. */
export const extPromptStages: Pick<
  PromptBuildHooks,
  'resolveNode' | 'transformWidgetValue'
> = {
  resolveNode: resolveExtLegacyVirtualNode,
  transformWidgetValue(graph, node, widgetName, value) {
    return runExtPromptWidgetTransforms(
      graph,
      node,
      widgetName,
      value as JsonValue
    )
  }
}

type QueueAfterRunListener = (event: {
  readonly docUid: DocumentUid
  readonly promptIds: readonly string[]
}) => void
type QueueRejectedListener = (docUid: DocumentUid) => void
type ExecutionStartListener = (event: ExecutionStartEvent) => void

const queueAfterRunListeners = new Set<QueueAfterRunListener>()
const queueRejectedListeners = new Set<QueueRejectedListener>()
const executionStartListeners = new Set<ExecutionStartListener>()

export function onExtQueueAfterRun(
  listener: QueueAfterRunListener
): Unsubscribe {
  queueAfterRunListeners.add(listener)
  return () => queueAfterRunListeners.delete(listener)
}

export function onExtQueueRejected(
  listener: QueueRejectedListener
): Unsubscribe {
  queueRejectedListeners.add(listener)
  return () => queueRejectedListeners.delete(listener)
}

export function onExtExecutionStart(
  listener: ExecutionStartListener
): Unsubscribe {
  executionStartListeners.add(listener)
  return () => executionStartListeners.delete(listener)
}

export function notifyExtQueueAfterRun(
  graphId: string,
  promptIds: readonly string[]
): void {
  if (queueAfterRunListeners.size === 0 || promptIds.length === 0) return
  const docUid = documentUidForGraphId(graphId)
  for (const listener of queueAfterRunListeners) {
    listener({ docUid, promptIds })
  }
}

export function notifyExtQueueRejected(graphId: string): void {
  if (queueRejectedListeners.size === 0) return
  const docUid = documentUidForGraphId(graphId)
  for (const listener of queueRejectedListeners) {
    listener(docUid)
  }
}

export function notifyExtExecutionStart(
  graphId: string,
  promptId?: string
): void {
  if (executionStartListeners.size === 0) return
  const docUid = documentUidForGraphId(graphId)
  for (const listener of executionStartListeners) {
    listener({ docUid, promptId })
  }
}

export function getExtEphemeralWriter(
  packId: PackId,
  docUid: DocumentUid
): EphemeralPresentWriter | undefined {
  return activeRuntime?.getEphemeralWriter(packId, docUid)
}

export function setExtWidgetValue(
  docUid: DocumentUid,
  nodeId: NodeId,
  widgetName: string,
  value: JsonValue,
  options?: { readonly coalesceKey?: string }
): boolean {
  const doc = activeRuntime?.getActiveDocumentReader()
  if (!doc || doc.info.uid !== docUid || !doc.getNode(nodeId)) return false
  const result = doc.edit((tx) => {
    tx.node(nodeId).widgets({ [widgetName]: value })
  }, options)
  return result.ok
}

export function collectExtMenuActionsForActiveDoc(
  target: MenuTarget,
  params: {
    readonly nodeId?: string
    readonly selectedNodeIds: readonly string[]
    readonly groupId?: string
  }
): readonly ResolvedMenuAction[] {
  void extRegistryVersion.value
  if (!activeRuntime) return []
  const doc = activeRuntime.getActiveDocumentReader()
  if (!doc) return []
  const ctx: MenuContext = {
    doc,
    nodeId: params.nodeId as NodeId | undefined,
    selectedNodeIds: params.selectedNodeIds as readonly NodeId[],
    groupId: params.groupId
  }
  return activeRuntime.registries.collectMenuActions(
    target,
    ctx,
    (packId, docUid) => activeRuntime?.getEphemeralWriter(packId, docUid)
  )
}
