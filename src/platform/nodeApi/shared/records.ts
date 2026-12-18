import { LGraphEventMode } from '@/lib/litegraph/src/litegraph'
import type {
  LGraph,
  LGraphGroup,
  LGraphNode
} from '@/lib/litegraph/src/litegraph'
import { toSafeJsonValue } from '@/platform/extApi/schema'
import { buildSlotRecords } from '@/platform/extApi/slotRef'
import type { SlotShape } from '@/platform/extApi/slotRef'
import type {
  GraphScopeId,
  GroupRecord,
  JsonValue,
  NodeId,
  NodeMode,
  NodeRecord,
  SlotRecord,
  SlotSide,
  WidgetRecord
} from '@/platform/extApi/types'

import { groupIdOf, idOf, slotIdOf, widgetIdOf } from './identities'
import { deepFreeze } from './savedCopy'

/** `value` as plain JSON; `null` for what JSON cannot hold. */
export function toSafeJson(value: unknown): JsonValue {
  return toSafeJsonValue(value) ?? null
}

function toNodeMode(mode: LGraphEventMode | undefined): NodeMode {
  if (mode === LGraphEventMode.NEVER) return 'never'
  if (mode === LGraphEventMode.BYPASS) return 'bypass'
  return 'always'
}

function slotRecords(
  nodeId: NodeId,
  side: SlotSide,
  shapes: readonly SlotShape[]
): SlotRecord[] {
  return shapes.flatMap((shape) => {
    const id = slotIdOf(nodeId, side, shape)
    return id ? [{ ...shape, id, nodeId, side }] : []
  })
}

function widgetRecords(nodeId: NodeId, node: LGraphNode): WidgetRecord[] {
  return (node.widgets ?? []).flatMap((widget) => {
    const id = widgetIdOf(nodeId, widget.name)
    if (!id) return []
    return [
      {
        id,
        nodeId,
        name: widget.name,
        type: widget.type,
        label: widget.label,
        value: toSafeJson(widget.value),
        disabled: Boolean(widget.disabled),
        hidden: Boolean(widget.hidden)
      }
    ]
  })
}

/** The frozen record of `node` in `graph`, built now; `undefined` for a node in no graph. */
export function nodeRecord(
  graph: LGraph,
  node: LGraphNode
): NodeRecord | undefined {
  const id = idOf(node)
  if (!id) return undefined
  const inputs = buildSlotRecords(
    node.inputs.map((input) => ({
      name: input.name,
      label: input.label ?? input.name,
      type: String(input.type),
      isWidgetInput: Boolean(input.widget),
      isConnected: input.link != null
    }))
  )
  const outputs = buildSlotRecords(
    node.outputs.map((output) => ({
      name: output.name,
      label: output.label ?? output.name,
      type: String(output.type),
      isWidgetInput: false,
      isConnected: Boolean(output.links && output.links.length > 0)
    }))
  )
  return deepFreeze({
    id,
    savedId: String(node.id),
    graphId: graph.id as GraphScopeId,
    type: node.type,
    title: node.title,
    mode: toNodeMode(node.mode),
    collapsed: Boolean(node.flags.collapsed),
    pinned: Boolean(node.flags.pinned),
    color: node.color || undefined,
    bgColor: node.bgcolor || undefined,
    position: { x: node.pos[0], y: node.pos[1] },
    size: { width: node.size[0], height: node.size[1] },
    inputs: slotRecords(id, 'input', inputs),
    outputs: slotRecords(id, 'output', outputs),
    widgets: widgetRecords(id, node)
  })
}

/** The frozen record of `group` in `graph`, built now. */
export function groupRecord(graph: LGraph, group: LGraphGroup): GroupRecord {
  return deepFreeze({
    id: groupIdOf(graph, group),
    graphId: graph.id as GraphScopeId,
    title: group.title,
    color: group.color || undefined,
    bounds: {
      x: group.pos[0],
      y: group.pos[1],
      width: group.size[0],
      height: group.size[1]
    },
    nodeIds: [...group.children]
      .filter((child): child is LGraphNode => 'type' in child)
      .flatMap((child) => idOf(child) ?? [])
  })
}
