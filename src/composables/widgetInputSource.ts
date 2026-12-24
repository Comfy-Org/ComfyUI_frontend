import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { computed, toValue } from 'vue'
import type { ComputedRef, MaybeRefOrGetter } from 'vue'

import { inputValue, outputPreview } from '@/core/graph/preview/outputPreview'
import { usePreviewImageUrls } from '@/core/graph/preview/previewImageUrls'
import type { PreviewValue } from '@/core/graph/preview/previewRegistry'
import { sourceOf } from '@/core/graph/preview/slotSource'
import type { InstanceSlot } from '@/core/graph/preview/slotSource'
import { SUBGRAPH_INPUT_ID } from '@/lib/litegraph/src/constants'
import type { LGraphNode, SubgraphNode } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useApp } from '@/scripts/appInstance'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'
import { getNodeByState } from '@/utils/graphTraversalUtil'
import { isSubgraph } from '@/utils/typeGuardUtil'

function viewedSubgraphHost(
  node: LGraphNode,
  renderedNodeId: NodeId,
): SubgraphNode | undefined {
  const rendered = useApp().canvas.graph?.getNodeById(renderedNodeId)
  if (rendered?.isSubgraphNode() && rendered.subgraph === node.graph)
    return rendered

  const graph = useCanvasStore().currentGraph
  if (!isSubgraph(graph) || graph !== node.graph) return undefined
  const { currentHost } = useSubgraphNavigationStore()
  const host = currentHost && getNodeByState(graph.rootGraph, currentHost)
  return host?.isSubgraphNode() ? host : undefined
}

function viewedInput(
  node: LGraphNode,
  inputName: string,
  renderedNodeId: NodeId,
): InstanceSlot {
  const host = viewedSubgraphHost(node, renderedNodeId)
  return { node, hosts: host ? [host] : [], name: inputName }
}

function widgetInputSource(
  node: LGraphNode,
  inputName: string,
  renderedNodeId: NodeId,
): InstanceSlot | undefined {
  return sourceOf(viewedInput(node, inputName, renderedNodeId))
}

export function widgetInputValue(
  node: LGraphNode,
  inputName: string,
  renderedNodeId: NodeId,
): unknown {
  return inputValue(viewedInput(node, inputName, renderedNodeId))
}

export function resolveWidgetInputSource(
  node: LGraphNode,
  inputName: string,
  renderedNodeId: NodeId,
): LGraphNode | undefined {
  return widgetInputSource(node, inputName, renderedNodeId)?.node
}

export function widgetInputPreview(
  node: LGraphNode,
  inputName: string,
  renderedNodeId: NodeId,
): PreviewValue | undefined {
  const source = widgetInputSource(node, inputName, renderedNodeId)
  return source && outputPreview(source)
}

/** The first image URL showing what a widget's input receives, rendered for the calling scope. */
export function useWidgetInputImageUrl(
  node: MaybeRefOrGetter<LGraphNode | null | undefined>,
  inputName: MaybeRefOrGetter<string | undefined>,
  renderedNodeId: MaybeRefOrGetter<NodeId>,
): ComputedRef<string | null> {
  const urls = usePreviewImageUrls(() => {
    const target = toValue(node)
    const name = toValue(inputName)
    return target && name !== undefined
      ? widgetInputPreview(target, name, toValue(renderedNodeId))
      : undefined
  })
  return computed(() => urls.value?.[0] ?? null)
}

export function isWidgetInputConnected(
  node: LGraphNode,
  slot: number,
  renderedNodeId: NodeId,
): boolean {
  const link = node.getInputLink(slot)
  if (!link) return false
  if (link.origin_id !== SUBGRAPH_INPUT_ID) return true
  const host = viewedSubgraphHost(node, renderedNodeId)
  return host ? host.isInputConnected(link.origin_slot) : true
}
