import type { NodeProperty } from '@comfyorg/graph-model/nodeProperty'
import type { TWidgetValue } from '@comfyorg/graph-model/widgets'
import {
  isFloatInputSpec,
  isIntInputSpec,
} from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'

import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { inputLink, outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import { rewriteBlocker } from '@/platform/graphRepair/graphRewrite'
import type {
  GraphRewrite,
  InputEnd,
  OutputEnd,
  RewiredLink,
  RewriteBlocker,
} from '@/platform/graphRepair/graphRewrite'

interface SplitNode {
  type: string
  /** Where the node goes, relative to the position of the replaced node. */
  offset(replaced: LGraphNode): readonly [number, number]
  /** By widget name on this node: the replaced node's widget whose value it takes. */
  widgets: Readonly<Record<string, string>>
  /** The replaced node's properties this node takes. */
  properties: readonly string[]
}

/** One node type replaced by several linked nodes: what each new node takes from it, how they link, and where its links land. */
export interface NodeSplitRule {
  type: string
  canRemove?: (node: LGraphNode) => boolean
  nodes: Readonly<Record<string, SplitNode>>
  connect: GraphRewrite['connect']
  /** By input name of the replaced node: the input its link moves to. */
  inputs: Readonly<Record<string, InputEnd>>
  /** By output name of the replaced node: the output its links move to. */
  outputs: Readonly<Record<string, OutputEnd>>
}

type NodeSplitSkipReason =
  | RewriteBlocker
  | 'unmappedLink'
  | 'outOfRange'
  | 'retainedData'

export interface NodeSplitPlan {
  rewrites: GraphRewrite[]
  skipped: { node: LGraphNode; reason: NodeSplitSkipReason }[]
}

function rewiredLinks(
  graph: LGraph,
  node: LGraphNode,
  rule: NodeSplitRule,
): RewiredLink[] | undefined {
  const incoming = node.inputs.flatMap((input, slot) => {
    const link = inputLink(graph, node.id, slot)
    return link ? [{ link, name: input.name }] : []
  })
  const outgoing = node.outputs.flatMap((output, slot) =>
    outputLinks(graph, node.id, slot).map((link) => ({
      link,
      name: output.name,
    })),
  )
  if (
    incoming.some(({ name }) => !Object.hasOwn(rule.inputs, name)) ||
    outgoing.some(({ name }) => !Object.hasOwn(rule.outputs, name))
  )
    return undefined
  return [
    ...incoming.map(({ link, name }) => ({ link, target: rule.inputs[name] })),
    ...outgoing.map(({ link, name }) => ({ link, origin: rule.outputs[name] })),
  ]
}

function widgetValues(
  node: LGraphNode,
  spec: SplitNode,
): Record<string, TWidgetValue> {
  return Object.fromEntries(
    Object.entries(spec.widgets).flatMap(([name, from]) => {
      const widget = node.widgets?.find((widget) => widget.name === from)
      return widget ? [[name, structuredClone(widget.value)]] : []
    }),
  )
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
    spec.properties.flatMap((name) => {
      const value = node.properties[name]
      if (value === undefined) return []
      return [
        [
          name,
          typeof value === 'object' ? LiteGraph.cloneObject(value) : value,
        ],
      ]
    }),
  )
}

function splitRewrite(
  graph: LGraph,
  node: LGraphNode,
  rule: NodeSplitRule,
): GraphRewrite | NodeSplitSkipReason {
  const blocker = rewriteBlocker(graph, node)
  if (blocker) return blocker
  if (rule.canRemove && !rule.canRemove(node)) return 'retainedData'
  const rewire = rewiredLinks(graph, node, rule)
  if (!rewire) return 'unmappedLink'
  const add: GraphRewrite['add'] = Object.entries(rule.nodes).map(
    ([key, spec]) => {
      const [x, y] = spec.offset(node)
      return {
        key,
        type: spec.type,
        pos: [node.pos[0] + x, node.pos[1] + y],
        widgets: widgetValues(node, spec),
        properties: properties(node, spec),
      }
    },
  )
  if (add.some(({ type, widgets }) => outsideInputRange(type, widgets)))
    return 'outOfRange'
  return { remove: [node], add, connect: rule.connect, rewire }
}

/**
 * Plans one rewrite per node of the rule's type among `nodes`, replacing it with the rule's linked nodes.
 * Plans nothing while one of those node types is not registered. Lists every node it leaves unchanged, with the reason.
 */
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
