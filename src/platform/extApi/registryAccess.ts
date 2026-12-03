import { ref } from 'vue'

import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'

import { peekExtensionNodeId } from './nodeIdentity'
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
  NodeId
} from './types'

let activeRuntime: ExtensionRuntime | undefined
let detachRegistry: (() => void) | undefined
let detachOverlay: (() => void) | undefined

/** Reactive version counter incremented when extension providers change. */
export const extRegistryVersion = ref(0)

/** Reactive version counter incremented when node status or progress overlays change. */
export const extOverlayVersion = ref(0)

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
  detachRegistry = undefined
  detachOverlay = undefined
  activeRuntime = runtime
  if (runtime) {
    detachRegistry = runtime.registries.onRegistryChange(() => {
      extRegistryVersion.value += 1
    })
    detachOverlay = runtime.registries.onOverlayChange(() => {
      extOverlayVersion.value += 1
    })
  }
  extRegistryVersion.value += 1
  extOverlayVersion.value += 1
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
