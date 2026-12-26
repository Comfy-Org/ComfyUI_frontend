import type { SlotLayout } from '@comfyorg/graph-model/layout'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { parseSlotId } from '@comfyorg/graph-model/slotId'
import type { SlotDirection, SlotId } from '@comfyorg/graph-model/slotId'

import type { LGraph } from '@/lib/litegraph/src/LGraph'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type { INodeSlot } from '@/lib/litegraph/src/litegraph'
import type { LinkConnectorAdapter } from '@/renderer/core/canvas/links/linkConnectorAdapter'
import { useSlotLinkDragUIState } from '@/renderer/core/canvas/links/slotLinkDragUIState'
import type { SlotDropCandidate } from '@/renderer/core/canvas/links/slotLinkDragUIState'
import { getGraphSlotLayout } from '@/renderer/core/canvas/litegraph/slotCalculations'
import { getSlotKey } from '@/renderer/core/layout/slots/slotIdentifier'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import type { SlotLinkDragContext } from '@/renderer/extensions/vueNodes/composables/slotLinkDragContext'

interface DropResolutionContext {
  adapter: LinkConnectorAdapter | null
  graph: LGraph | null
  session: SlotLinkDragContext
}

function getCandidateSlotLayout(
  graph: LGraph,
  rawKey: string,
): { key: SlotId; layout: SlotLayout } | null {
  const identifier = parseSlotId(rawKey)
  if (!identifier) return null
  const layout = getGraphSlotLayout(
    graph,
    identifier.nodeId,
    identifier.index,
    identifier.direction === 'input',
  )

  return layout ? { key: identifier.key, layout } : null
}

/** The slot a link of `type` lands on when it is dropped on `node`'s body. */
export function preferredSlotIndex(
  node: LGraphNode,
  direction: SlotDirection,
  type: INodeSlot['type'],
): number | undefined {
  return direction === 'input'
    ? node.findInputByType(type)?.index
    : node.findOutputByType(type)?.index
}

export const resolveSlotTargetCandidate = (
  target: EventTarget | null,
  { adapter, graph }: DropResolutionContext,
): SlotDropCandidate | null => {
  const { state: dragState, setCompatibleForKey } = useSlotLinkDragUIState()
  if (!(target instanceof HTMLElement)) return null

  const elWithKey = target
    .closest('.lg-slot, .lg-node-widget')
    ?.querySelector<HTMLElement>('[data-slot-key]')
  const rawKey = elWithKey?.dataset['slotKey']
  if (!rawKey) return null

  if (!graph) return null
  const candidateLayout = getCandidateSlotLayout(graph, rawKey)
  if (!candidateLayout) return null
  const { key, layout } = candidateLayout

  const candidate: SlotDropCandidate = { layout, compatible: false }

  if (adapter) {
    const cached = dragState.compatible.get(key)
    if (cached != null) {
      candidate.compatible = cached
    } else {
      const nodeId: NodeId = layout.nodeId
      const compatible =
        layout.type === 'input'
          ? adapter.isInputValidDrop(nodeId, layout.index)
          : adapter.isOutputValidDrop(nodeId, layout.index)

      setCompatibleForKey(key, compatible)
      candidate.compatible = compatible
    }
  }

  return candidate
}

export const resolveNodeSurfaceSlotCandidate = (
  target: EventTarget | null,
  { adapter, graph, session }: DropResolutionContext,
): SlotDropCandidate | null => {
  const { setCompatibleForKey } = useSlotLinkDragUIState()
  if (!(target instanceof HTMLElement)) return null

  const elWithNode = target.closest<HTMLElement>('[data-node-id]')
  const nodeIdAttr = elWithNode?.dataset['nodeId']
  if (!nodeIdAttr) return null

  if (!adapter || !graph) return null

  const nodeId: NodeId = toNodeId(nodeIdAttr)

  const cachedPreferredSlotForNode = session.preferredSlotForNode.get(nodeId)
  if (cachedPreferredSlotForNode !== undefined) {
    return cachedPreferredSlotForNode
      ? { layout: cachedPreferredSlotForNode.layout, compatible: true }
      : null
  }

  const node = graph.getNodeById(nodeId)
  if (!node) return null

  const firstLink = adapter.renderLinks.at(0)
  if (!firstLink) return null

  const connectingTo = adapter.linkConnector.state.connectingTo
  if (connectingTo !== 'input' && connectingTo !== 'output') return null

  const isInput = connectingTo === 'input'
  const index = preferredSlotIndex(node, connectingTo, firstLink.fromSlot.type)
  if (index == null) {
    session.preferredSlotForNode.set(nodeId, null)
    return null
  }

  const key = getSlotKey(nodeId, index, isInput)
  const rendered =
    node.flags.collapsed ||
    node.type === 'Reroute' ||
    layoutStore.derivedSlotAnchorOf(
      graph.rootGraph.id,
      nodeId,
      index,
      isInput ? 'input' : 'output',
    )
  const layout = rendered && getGraphSlotLayout(graph, nodeId, index, isInput)
  if (!layout) {
    session.preferredSlotForNode.set(nodeId, null)
    return null
  }

  const compatible = isInput
    ? adapter.isInputValidDrop(nodeId, index)
    : adapter.isOutputValidDrop(nodeId, index)

  setCompatibleForKey(key, compatible)

  if (!compatible) {
    session.preferredSlotForNode.set(nodeId, null)
    return null
  }

  const preferred = { index, key, layout }
  session.preferredSlotForNode.set(nodeId, preferred)

  return { layout, compatible: true }
}
