import type { NodeProperty } from '@comfyorg/graph-model/nodeProperty'
import type { TWidgetValue } from '@comfyorg/graph-model/widgets'
import {
  isFloatInputSpec,
  isIntInputSpec,
} from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'
import { cloneDeep } from 'es-toolkit'

import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { inputLink, outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import { rewriteBlocker } from '@/platform/graphRepair/graphRewrite'
import type {
  GraphRewrite,
  InputEnd,
  OutputEnd,
  RewriteBlocker,
  RewriteNode,
} from '@/platform/graphRepair/graphRewrite'

interface SplitNode {
  type: string
  copyWidgets?: readonly string[] | Readonly<Record<string, string>>
  copyProperties?: readonly string[]
}

type SplitEnd = readonly [nodeKey: string, portName: string]

export interface NodeSplitRule {
  type: string
  blocker?: (node: LGraphNode) => NodeSplitSkipReason | undefined
  nodes: Readonly<Record<string, SplitNode>>
  connect: readonly (readonly [SplitEnd, SplitEnd])[]
  inputs?: Readonly<Record<string, SplitEnd | null>>
  outputs: Readonly<Record<string, SplitEnd>>
}

type NodeSplitSkipReason =
  | RewriteBlocker
  | 'unmappedLink'
  | 'outOfRange'
  | 'missingWidget'
  | 'invalidTemplate'
  | 'retainedData'
  | 'unsupportedFormat'
  | 'failed'

export interface NodeSplitPlan {
  rewrites: GraphRewrite[]
  skipped: { node: LGraphNode; reason: NodeSplitSkipReason }[]
}

function widgetValues(
  node: LGraphNode,
  spec: SplitNode,
): Record<string, TWidgetValue> | undefined {
  const copies: readonly (readonly [string, string])[] = Array.isArray(
    spec.copyWidgets,
  )
    ? spec.copyWidgets.map((name: string) => [name, name])
    : Object.entries(spec.copyWidgets ?? {})
  const values = new Map<string, TWidgetValue>()
  for (const [name, from] of copies) {
    const widget = node.widgets?.find((widget) => widget.name === from)
    if (!widget) return undefined
    values.set(name, structuredClone(cloneDeep(widget.value)))
  }
  return Object.fromEntries(values)
}

function outsideInputRange(
  type: string,
  values: Readonly<Record<string, TWidgetValue>>,
): boolean {
  const nodeDef = LiteGraph.registered_node_types[type]?.nodeData
  if (!(nodeDef instanceof ComfyNodeDefImpl)) return false
  return Object.entries(values).some(([name, value]) => {
    if (typeof value !== 'number' || !Object.hasOwn(nodeDef.inputs, name))
      return false
    const spec = nodeDef.inputs[name]
    if (!isIntInputSpec(spec) && !isFloatInputSpec(spec)) return false
    return value < (spec.min ?? -Infinity) || value > (spec.max ?? Infinity)
  })
}

function properties(
  node: LGraphNode,
  spec: SplitNode,
): Record<string, NodeProperty> {
  return Object.fromEntries(
    (spec.copyProperties ?? []).flatMap((name) => {
      const value = node.properties[name]
      if (value === undefined) return []
      return [[name, structuredClone(cloneDeep(value))]]
    }),
  )
}

function splitNodes(
  graph: LGraph,
  node: LGraphNode,
  rule: NodeSplitRule,
): Map<string, RewriteNode> | NodeSplitSkipReason {
  const blocker = rewriteBlocker(graph, node)
  if (blocker) return blocker
  const ruleBlocker = rule.blocker?.(node)
  if (ruleBlocker) return ruleBlocker
  const nodes = new Map<string, RewriteNode>()
  try {
    for (const [key, spec] of Object.entries(rule.nodes)) {
      const widgets = widgetValues(node, spec)
      if (!widgets) return 'missingWidget'
      if (outsideInputRange(spec.type, widgets)) return 'outOfRange'
      nodes.set(key, {
        type: spec.type,
        widgets,
        properties: properties(node, spec),
      })
    }
  } catch {
    return 'failed'
  }
  return nodes
}

function splitConnections(
  connections: NodeSplitRule['connect'],
  inputEnd: (end: SplitEnd) => InputEnd | undefined,
  outputEnd: (end: SplitEnd) => OutputEnd | undefined,
) {
  const connect: NonNullable<GraphRewrite['connect']>[number][] = []
  for (const [origin, target] of connections) {
    const from = outputEnd(origin)
    const to = inputEnd(target)
    if (!from || !to) return undefined
    connect.push({ from, to })
  }
  return connect
}

function splitTemplate(
  rule: NodeSplitRule,
  nodes: ReadonlyMap<string, RewriteNode>,
) {
  function inputEnd([key, input]: SplitEnd): InputEnd | undefined {
    const node = nodes.get(key)
    return node && { node, input }
  }
  function outputEnd([key, output]: SplitEnd): OutputEnd | undefined {
    const node = nodes.get(key)
    return node && { node, output }
  }
  const inputEnds = new Map<string, InputEnd | null>()
  for (const [name, end] of Object.entries(rule.inputs ?? {})) {
    const to = end === null ? null : inputEnd(end)
    if (to === undefined) return 'invalidTemplate'
    inputEnds.set(name, to)
  }
  const outputEnds = new Map<string, OutputEnd>()
  for (const [name, end] of Object.entries(rule.outputs)) {
    const to = outputEnd(end)
    if (!to) return 'invalidTemplate'
    outputEnds.set(name, to)
  }
  const connect = splitConnections(rule.connect, inputEnd, outputEnd)
  if (!connect) return 'invalidTemplate'
  return { inputEnds, outputEnds, connect }
}

function splitRewrite(
  graph: LGraph,
  node: LGraphNode,
  rule: NodeSplitRule,
): GraphRewrite | NodeSplitSkipReason {
  const nodes = splitNodes(graph, node, rule)
  if (typeof nodes === 'string') return nodes
  const template = splitTemplate(rule, nodes)
  if (typeof template === 'string') return template
  const { inputEnds, outputEnds, connect } = template
  const inputs: NonNullable<GraphRewrite['inputs']>[number][] = []
  for (const [slot, input] of node.inputs.entries()) {
    if (!inputLink(graph, node.id, slot)) continue
    const to = inputEnds.get(input.name)
    if (to === undefined) return 'unmappedLink'
    inputs.push({ from: { node, slot: input }, to })
  }
  const outputs: NonNullable<GraphRewrite['outputs']>[number][] = []
  for (const [slot, output] of node.outputs.entries()) {
    if (!outputLinks(graph, node.id, slot).length) continue
    const to = outputEnds.get(output.name)
    if (!to) return 'unmappedLink'
    outputs.push({ from: { node, slot: output }, to })
  }
  return {
    remove: [node],
    nodes: [...nodes.values()],
    inputs,
    outputs,
    connect,
  }
}

export function planNodeSplit(
  graph: LGraph,
  nodes: Iterable<LGraphNode>,
  rule: NodeSplitRule,
): NodeSplitPlan {
  const plan: NodeSplitPlan = { rewrites: [], skipped: [] }
  if (
    Object.values(rule.nodes).some(
      ({ type }) => !Object.hasOwn(LiteGraph.registered_node_types, type),
    )
  )
    return plan
  for (const node of nodes) {
    if (node.graph !== graph || node.type !== rule.type) continue
    const planned = splitRewrite(graph, node, rule)
    if (typeof planned === 'string')
      plan.skipped.push({ node, reason: planned })
    else plan.rewrites.push(planned)
  }
  return plan
}
