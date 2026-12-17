import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'

const MAX_PROMPT_PREFILL_TEXT_LENGTH = 4096
const MAX_PROMPT_PREFILL_PARAM_LENGTH = 8192
const MAX_IDENTIFIER_LENGTH = 256
const MAX_WIDGET_INDEX = 256

const NON_TEXT_WIDGET_TYPES = new Set([
  'combo',
  'number',
  'toggle',
  'button',
  'slider',
  'boolean'
])

interface SubgraphPromptTarget {
  subgraphId?: string
  nodeId: number
  nodeType?: string
  widgetName: string
  widgetIndex: number
}

interface PromptTarget {
  nodeId: number
  nodeType: string
  widgetName: string
  widgetIndex: number
  subgraphTarget?: SubgraphPromptTarget
}

export interface PromptPrefill {
  text: string
  target: PromptTarget
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function readBoundedString(
  value: unknown,
  maxLength: number
): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > maxLength) return undefined
  return trimmed
}

function readNonNegativeInt(
  value: unknown,
  maxValue: number
): number | undefined {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= maxValue
    ? value
    : undefined
}

function readNodeId(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value)
    ? value
    : undefined
}

function normalizeSubgraphTarget(
  raw: unknown
): SubgraphPromptTarget | undefined {
  const rec = asRecord(raw)
  if (!rec) return undefined
  const nodeId = readNodeId(rec.nodeId ?? rec.node_id)
  const widgetName = readBoundedString(
    rec.widgetName ?? rec.widget_name,
    MAX_IDENTIFIER_LENGTH
  )
  const widgetIndex = readNonNegativeInt(
    rec.widgetIndex ?? rec.widget_index,
    MAX_WIDGET_INDEX
  )
  if (nodeId === undefined || !widgetName || widgetIndex === undefined) {
    return undefined
  }
  const subgraphId = readBoundedString(
    rec.subgraphId ?? rec.subgraph_id,
    MAX_IDENTIFIER_LENGTH
  )
  const nodeType = readBoundedString(
    rec.nodeType ?? rec.node_type,
    MAX_IDENTIFIER_LENGTH
  )
  return {
    nodeId,
    widgetName,
    widgetIndex,
    ...(subgraphId ? { subgraphId } : {}),
    ...(nodeType ? { nodeType } : {})
  }
}

export function normalizePromptPrefill(
  raw: unknown
): PromptPrefill | undefined {
  const rec = asRecord(raw)
  if (!rec) return undefined
  const text = readBoundedString(rec.text, MAX_PROMPT_PREFILL_TEXT_LENGTH)
  const targetRec = asRecord(rec.target)
  if (!text || !targetRec) return undefined

  const nodeId = readNodeId(targetRec.nodeId ?? targetRec.node_id)
  const nodeType = readBoundedString(
    targetRec.nodeType ?? targetRec.node_type,
    MAX_IDENTIFIER_LENGTH
  )
  const widgetName = readBoundedString(
    targetRec.widgetName ?? targetRec.widget_name,
    MAX_IDENTIFIER_LENGTH
  )
  const widgetIndex = readNonNegativeInt(
    targetRec.widgetIndex ?? targetRec.widget_index,
    MAX_WIDGET_INDEX
  )
  if (
    nodeId === undefined ||
    !nodeType ||
    !widgetName ||
    widgetIndex === undefined
  ) {
    return undefined
  }

  const rawSubgraph = targetRec.subgraphTarget ?? targetRec.subgraph_target
  const subgraphTarget =
    rawSubgraph !== undefined ? normalizeSubgraphTarget(rawSubgraph) : undefined
  if (rawSubgraph !== undefined && !subgraphTarget) return undefined

  return {
    text,
    target: {
      nodeId,
      nodeType,
      widgetName,
      widgetIndex,
      ...(subgraphTarget ? { subgraphTarget } : {})
    }
  }
}

export function parsePromptPrefillParam(
  raw: unknown
): PromptPrefill | undefined {
  if (
    typeof raw !== 'string' ||
    raw.length === 0 ||
    raw.length > MAX_PROMPT_PREFILL_PARAM_LENGTH
  ) {
    return undefined
  }
  try {
    return normalizePromptPrefill(JSON.parse(raw))
  } catch {
    return undefined
  }
}

function isTextWidget(widget: IBaseWidget): boolean {
  const widgetType = widget.type.toLowerCase()
  if (NON_TEXT_WIDGET_TYPES.has(widgetType)) return false
  return (
    typeof widget.value === 'string' ||
    widget.value === undefined ||
    widget.value === null
  )
}

function resolveTextWidget(
  node: LGraphNode,
  widgetName: string,
  widgetIndex: number
): IBaseWidget | undefined {
  const widget = node.widgets?.[widgetIndex]
  if (!widget || widget.name !== widgetName || !isTextWidget(widget)) {
    return undefined
  }
  return widget
}

function setTextWidgetValue(
  widget: IBaseWidget,
  text: string,
  node: LGraphNode
): void {
  widget.value = text
  try {
    widget.callback?.(text, undefined, node, undefined, undefined)
  } catch {
    // Widget callbacks can fail in headless/test contexts; ignore safely.
  }
  node.graph?.setDirtyCanvas(true, false)
}

function applySubgraphPrefill(
  outerNode: LGraphNode,
  target: PromptTarget,
  subgraphTarget: SubgraphPromptTarget,
  text: string
): boolean {
  if (
    typeof outerNode.isSubgraphNode !== 'function' ||
    !outerNode.isSubgraphNode()
  ) {
    return false
  }
  const subgraph = outerNode.subgraph
  if (subgraphTarget.subgraphId && subgraph.id !== subgraphTarget.subgraphId) {
    return false
  }
  const innerNode = subgraph.getNodeById(toNodeId(subgraphTarget.nodeId))
  if (!innerNode) return false
  if (subgraphTarget.nodeType && innerNode.type !== subgraphTarget.nodeType) {
    return false
  }
  const innerWidget = resolveTextWidget(
    innerNode,
    subgraphTarget.widgetName,
    subgraphTarget.widgetIndex
  )
  if (!innerWidget) return false

  setTextWidgetValue(innerWidget, text, innerNode)
  const outerWidget = resolveTextWidget(
    outerNode,
    target.widgetName,
    target.widgetIndex
  )
  if (
    outerWidget &&
    outerWidget !== innerWidget &&
    outerWidget.value !== text
  ) {
    setTextWidgetValue(outerWidget, text, outerNode)
  }
  return true
}

/**
 * Safely applies a validated search prompt prefill onto a hydrated graph.
 * Validates node ID, node type, widget name/index, and optional subgraph target,
 * failing silently (returning false) whenever the graph has drifted.
 */
export function applyPromptPrefill(
  graph: LGraph,
  rawPrefill: unknown
): boolean {
  const prefill = normalizePromptPrefill(rawPrefill)
  if (!prefill) return false

  const { text, target } = prefill
  const node = graph.getNodeById(toNodeId(target.nodeId))
  if (!node || node.type !== target.nodeType) return false

  if (target.subgraphTarget) {
    return applySubgraphPrefill(node, target, target.subgraphTarget, text)
  }

  const widget = resolveTextWidget(node, target.widgetName, target.widgetIndex)
  if (!widget) return false

  setTextWidgetValue(widget, text, node)
  return true
}
