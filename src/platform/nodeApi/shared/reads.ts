import { useApp } from '@/scripts/appInstance'
import type {
  Bounds,
  ComfyGroups,
  ComfyNodeReads,
  ComfySlotReads,
  ComfyWidgetReads,
  NodeId,
  SlotSide
} from '@/platform/extApi/types'
import { getNodeByExecutionId } from '@/utils/graphTraversalUtil'

import {
  activeRoot,
  idOf,
  openDocument,
  resolveGroup,
  resolveMember,
  resolveNode,
  widgetIdOf
} from './identities'
import { groupRecord, nodeRecord } from './records'
import { editRefusal } from './runningAs'
import { deepFreeze, savedCopier, savedRecord } from './savedCopy'

const copyOfSaved = savedCopier()

function liveNode(id: unknown) {
  return resolveNode(id)?.node
}

function screenRect(id: unknown): Bounds | undefined {
  const node = liveNode(id)
  const canvas = useApp().canvasOrUndefined
  if (!node || !canvas || canvas.graph !== node.graph) return undefined
  const { ds } = canvas
  const canvasRect = canvas.canvas.getBoundingClientRect()
  return deepFreeze({
    x: canvasRect.left + (node.pos[0] + ds.offset[0]) * ds.scale,
    y: canvasRect.top + (node.pos[1] + ds.offset[1]) * ds.scale,
    width: node.size[0] * ds.scale,
    height: node.size[1] * ds.scale
  })
}

function widgetOf(id: unknown) {
  const owner = resolveMember(id)
  if (owner?.member.kind !== 'widget') return undefined
  const { name } = owner.member
  const found = resolveNode(owner.nodeId)
  const record = found && nodeRecord(found.graph, found.node)
  return record?.widgets.find((widget) => widget.name === name)
}

/** `comfy.nodes`: reads of one node by its `NodeId`, each a frozen snapshot built at the call. */
export const nodeReads: ComfyNodeReads = Object.freeze({
  get(id: NodeId | undefined) {
    const found = resolveNode(id)
    return found && nodeRecord(found.graph, found.node)
  },
  find(doc: unknown, savedId: unknown, graphId?: unknown) {
    const root = openDocument(doc)?.graph
    if (!root || typeof savedId !== 'string') return undefined
    const graph =
      graphId === undefined || graphId === root.id
        ? root
        : typeof graphId === 'string'
          ? root.subgraphs.get(graphId)
          : undefined
    const node = graph?.nodes.find(
      (candidate) => String(candidate.id) === savedId
    )
    return node && idOf(node)
  },
  findByExecutionId(executionId: unknown, doc?: unknown) {
    const root = doc === undefined ? activeRoot() : openDocument(doc)?.graph
    if (!root || typeof executionId !== 'string') return undefined
    const node = getNodeByExecutionId(root, executionId)
    return node ? idOf(node) : undefined
  },
  getProperty(id: unknown, name: unknown) {
    const node = liveNode(id)
    if (!node || typeof name !== 'string') return undefined
    return copyOfSaved('nodes.getProperty', node.properties, name)
  },
  getProperties(id: unknown) {
    const node = liveNode(id)
    return node
      ? savedRecord(copyOfSaved('nodes.getProperties', node.properties))
      : undefined
  },
  getScreenRect: screenRect,
  centerOn(id: unknown) {
    if (editRefusal('nodes.centerOn')) return false
    const node = liveNode(id)
    const canvas = useApp().canvasOrUndefined
    if (!node || !canvas || canvas.graph !== node.graph) return false
    canvas.centerOnNode(node)
    return true
  }
})

/** `comfy.widgets`: reads of one widget by its `WidgetId`. */
export const widgetReads: ComfyWidgetReads = Object.freeze({
  find(nodeId: unknown, name: unknown) {
    const node = liveNode(nodeId)
    const id = node && idOf(node)
    const known = node?.widgets?.some((widget) => widget.name === name)
    return id && known && typeof name === 'string'
      ? widgetIdOf(id, name)
      : undefined
  },
  get: widgetOf,
  getValue(id: unknown) {
    return widgetOf(id)?.value
  }
})

function isSide(side: unknown): side is SlotSide {
  return side === 'input' || side === 'output'
}

/** `comfy.slots`: finds one slot's `SlotId`. */
export const slotReads: ComfySlotReads = Object.freeze({
  find(nodeId: unknown, side: unknown, name: unknown, occurrence?: unknown) {
    const found = resolveNode(nodeId)
    const record = found && nodeRecord(found.graph, found.node)
    if (!record || !isSide(side) || typeof name !== 'string') return undefined
    const wanted = occurrence ?? 0
    const slot = (side === 'input' ? record.inputs : record.outputs).find(
      (candidate) => candidate.name === name && candidate.occurrence === wanted
    )
    return slot?.id
  }
})

/** `comfy.groups`: reads of one group by its `GroupId`. */
export const groupReads: ComfyGroups = Object.freeze({
  get(id: unknown) {
    const found = resolveGroup(id)
    return found && groupRecord(found.graph, found.group)
  }
})
