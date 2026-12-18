import { ref } from 'vue'

import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  documentOfGraphId,
  documentOfRoot,
  idOf,
  peekId
} from '@/platform/nodeApi/shared/identities'
import type { PromptBuildHooks } from '@/utils/executionUtil'

import type { RegisteredWidgetType, ResolvedMenuAction } from './registries'
import type { ExtensionRuntime } from './runtime'
import { isSavableJsonValue } from './schema'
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
  LinkId,
  MenuContext,
  MenuTarget,
  MergedNodePresentation,
  GroupId,
  NodeId,
  PackId,
  TextCommandEdit,
  TextCommandInput,
  Unsubscribe
} from './types'

let activeRuntime: ExtensionRuntime | undefined
let detachRegistry: (() => void) | undefined
let detachPresentation: (() => void) | undefined

/** Reactive version counter incremented when extension providers change. */
export const extRegistryVersion = ref(0)

/** Reactive version counter incremented when declarative or ephemeral presentation changes. */
export const extPresentationVersion = ref(0)

/** Binds or clears the lazily loaded active extension runtime. */
export function setActiveExtensionRuntime(
  runtime: ExtensionRuntime | undefined
): void {
  detachRegistry?.()
  detachPresentation?.()
  detachRegistry = undefined
  detachPresentation = undefined
  activeRuntime = runtime
  if (runtime) {
    detachRegistry = runtime.registries.onRegistryChange(() => {
      extRegistryVersion.value += 1
    })
    detachPresentation = runtime.presentation.onChange(() => {
      extPresentationVersion.value += 1
    })
  }
  extRegistryVersion.value += 1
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

export function listExtAttachedWidgets(
  nodeType: string
): ReturnType<ExtensionRuntime['registries']['listAttachedWidgets']> {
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

export function evaluateExtNodePresentationForNode(
  node: LGraphNode,
  owningPackId?: PackId
): MergedNodePresentation | undefined {
  void extPresentationVersion.value
  if (!activeRuntime) return undefined
  const doc = activeRuntime.getActiveDocumentReader()
  if (!doc) return undefined
  const extNodeId = peekId(node)
  if (!extNodeId) return undefined
  const record = activeRuntime.nodes.get(extNodeId)
  if (!record) return undefined
  return activeRuntime.presentation.evaluateNode(record, { owningPackId })
}

export function dispatchExtNodeDoubleClick(node: LGraphNode): void {
  if (!activeRuntime) return
  const doc = activeRuntime.getActiveDocumentReader()
  const extNodeId = idOf(node)
  if (!doc || !extNodeId) return
  activeRuntime.registries.dispatchNodeDoubleClick(doc, extNodeId)
}

export function getExtNodePreviewsForNode(
  graph: LGraph,
  node: LGraphNode
): readonly EphemeralPreviewItem[] {
  void extPresentationVersion.value
  if (!activeRuntime) return []
  const extNodeId = peekId(node)
  if (!extNodeId) return []
  return activeRuntime.presentation.getNodePreviews(
    documentOfRoot(graph.rootGraph),
    extNodeId
  )
}

export function normalizeExtWidgetValue(
  node: LGraphNode,
  widgetName: string,
  value: JsonValue
): JsonValue {
  if (!activeRuntime || !activeRuntime.registries.hasWidgetNormalizers()) {
    return value
  }
  const doc = activeRuntime.getActiveDocumentReader()
  const nodeId = idOf(node)
  if (!doc || !nodeId) return value
  return activeRuntime.registries.normalizeWidgetValue({
    doc,
    nodeId,
    nodeType: node.type,
    widgetName,
    value
  })
}

export function evaluateExtConnectionRules(
  outputNode: LGraphNode,
  outputIndex: number,
  inputNode: LGraphNode,
  inputIndex: number
): boolean {
  if (!activeRuntime || !activeRuntime.registries.hasConnectionRules()) {
    return true
  }
  const doc = activeRuntime.getActiveDocumentReader()
  const sourceId = idOf(outputNode)
  const targetId = idOf(inputNode)
  if (!doc || !sourceId || !targetId) return true
  const sourceRecord = activeRuntime.nodes.get(sourceId)
  const targetRecord = activeRuntime.nodes.get(targetId)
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
  node: LGraphNode,
  file: File
): Promise<boolean> {
  if (!activeRuntime) return false
  const doc = activeRuntime.getActiveDocumentReader()
  const nodeId = idOf(node)
  if (!doc || !nodeId) return false
  return activeRuntime.registries.dispatchNodeDrop(doc, nodeId, node.type, file)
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

function resolveExtLegacyVirtualNode(
  _graph: LGraph,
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
  const nodeId = idOf(node)
  const record = nodeId && activeRuntime.nodes.get(nodeId)
  if (!doc || !record) return { omitFromPrompt: false, overrides: {} }
  return activeRuntime.promptPipeline.resolveLegacyVirtualNode(doc, record)
}

async function runExtPromptWidgetTransforms(
  graph: LGraph,
  node: LGraphNode,
  widgetName: string,
  value: unknown
): ReturnType<PromptBuildHooks['transformWidgetValue']> {
  if (
    !activeRuntime ||
    !activeRuntime.promptPipeline.hasTransforms() ||
    !isSavableJsonValue(value)
  ) {
    return { ok: true, value }
  }
  const doc = activeRuntime.getActiveDocumentReader()
  const nodeId = idOf(node)
  const record = nodeId && activeRuntime.nodes.get(nodeId)
  const widgetRecord =
    record && record.widgets.find((w) => w.name === widgetName)
  if (!doc || !record || !widgetRecord) return { ok: true, value }
  const { signal } = new AbortController()
  const docUid = documentOfRoot(graph.rootGraph)
  return activeRuntime.promptPipeline.runWidgetTransforms(
    {
      doc,
      node: record,
      widget: widgetRecord,
      widgetMeta: {},
      value
    },
    (packId) =>
      activeRuntime!.createPromptTransformContext(packId, docUid, signal)
  )
}

/** The prompt stages a prompt build asks of the extension API. */
export const extPromptStages: Pick<
  PromptBuildHooks,
  'resolveNode' | 'transformWidgetValue'
> = {
  resolveNode: resolveExtLegacyVirtualNode,
  transformWidgetValue: runExtPromptWidgetTransforms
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
  const docUid = documentOfGraphId(graphId)
  if (!docUid) return
  for (const listener of queueAfterRunListeners) {
    listener({ docUid, promptIds })
  }
}

export function notifyExtQueueRejected(graphId: string): void {
  if (queueRejectedListeners.size === 0) return
  const docUid = documentOfGraphId(graphId)
  if (!docUid) return
  for (const listener of queueRejectedListeners) {
    listener(docUid)
  }
}

export function notifyExtExecutionStart(
  graphId: string,
  promptId?: string
): void {
  if (executionStartListeners.size === 0) return
  const docUid = documentOfGraphId(graphId)
  if (!docUid) return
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
  if (!doc || doc.info.uid !== docUid || !activeRuntime?.nodes.get(nodeId))
    return false
  const result = doc.edit((tx) => {
    tx.node(nodeId).widgets({ [widgetName]: value })
  }, options)
  return result.ok
}

export function collectExtMenuActionsForActiveDoc(
  target: MenuTarget,
  params: {
    readonly nodeId?: NodeId
    readonly selectedNodeIds: readonly NodeId[]
    readonly groupId?: GroupId
    readonly linkId?: LinkId
  }
): readonly ResolvedMenuAction[] {
  void extRegistryVersion.value
  if (!activeRuntime) return []
  const doc = activeRuntime.getActiveDocumentReader()
  if (!doc) return []
  const ctx: MenuContext = {
    doc,
    nodeId: params.nodeId,
    selectedNodeIds: params.selectedNodeIds,
    groupId: params.groupId,
    linkId: params.linkId
  }
  return activeRuntime.registries.collectMenuActions(
    target,
    ctx,
    (packId, docUid) => activeRuntime?.getEphemeralWriter(packId, docUid)
  )
}
