import { ref } from 'vue'

import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'

import { getExtensionNodeId, peekExtensionNodeId } from './nodeIdentity'
import type {
  NodeOverlaySnapshot,
  RegisteredWidgetType,
  ResolvedMenuAction
} from './registries'
import type { ExtensionRuntime } from './runtime'
import type {
  AssetMetadata,
  CompletionItem,
  CompletionQuery,
  DocumentUid,
  MenuContext,
  MenuTarget,
  MergedNodePresentation,
  NodeBadgeSpec,
  NodeId,
  PackId,
  TextCommandEdit,
  TextCommandInput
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
  return activeRuntime.registries.collectMenuActions(target, ctx)
}
