import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID
} from '@/lib/litegraph/src/constants'
import type {
  ISlotType,
  LGraph,
  LGraphNode
} from '@/lib/litegraph/src/litegraph'
import { LGraphEventMode } from '@/lib/litegraph/src/litegraph'
import type { LLink } from '@/lib/litegraph/src/LLink'
import { slotFloatingLinks } from '@/lib/litegraph/src/LLink'
import { inputLink, outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import type {
  GraphRewrite,
  RewiredLink
} from '@/platform/graphRepair/graphRewrite'
import { isInstalledFrom } from '@/platform/graphRepair/packIdentity'

/** A node's result in the target's syntax, with `{name}` standing for the node's input of that name. */
export interface ExpressionTemplate {
  expression: string
  /** The target output slot that carries the result. */
  output: number
}

export type ExpressionTemplateSource =
  | ExpressionTemplate
  | ((node: LGraphNode) => ExpressionTemplate | undefined)

export interface FoldableNodeType {
  /** The folder under custom_nodes that defines the type; omitted for a core node. */
  pack?: string
  template: ExpressionTemplateSource
}

interface ExpressionTarget {
  type: string
  expressionWidget: string
  inputGroup: string
  variables: readonly string[]
  minInputs: number
  variable(name: string): string
  literal(value: unknown, type: ISlotType | undefined): string | undefined
  accepts(type: ISlotType | undefined): boolean
  /** Returns `text` ready to sit between `before` and `after` inside a larger expression. */
  embed(text: string, before: string, after: string): string
}

/** Node types that each read as an expression over their inputs, and the node that can hold several combined. */
export interface ExpressionFoldRule {
  target: ExpressionTarget
  templates: Readonly<Record<string, FoldableNodeType>>
}

export type ExpressionFoldSkipReason =
  | 'bypassed'
  | 'locked'
  | 'floatingLink'
  | 'subgraphIO'
  | 'virtualSource'
  | 'unsupportedOperation'
  | 'unsupportedSource'
  | 'unsupportedValue'
  | 'noLinkedInput'
  | 'tooManyInputs'

export interface ExpressionFoldPlan {
  rewrites: GraphRewrite[]
  skipped: { node: LGraphNode; reason: ExpressionFoldSkipReason }[]
}

type Folded =
  | { ok: true; text: string }
  | { ok: false; reason: ExpressionFoldSkipReason }

interface Fold {
  region: Set<LGraphNode>
  names: Map<string, string>
  inputs: RewiredLink[]
}

const foldedKey = 'folded'
const placeholder = /\{(\w+)\}/

function written(text: string): Folded {
  return { ok: true, text }
}

function refused(reason: ExpressionFoldSkipReason): Folded {
  return { ok: false, reason }
}

function templateInputs(template: string): string[] {
  return template.split(placeholder).filter((_, index) => index % 2 === 1)
}

function inputLinks(graph: LGraph, node: LGraphNode): LLink[] {
  return node.inputs.flatMap((_, slot) => inputLink(graph, node.id, slot) ?? [])
}

function allOutputLinks(graph: LGraph, node: LGraphNode): LLink[] {
  return node.outputs.flatMap((_, slot) => outputLinks(graph, node.id, slot))
}

function hasFloatingLink(graph: LGraph, node: LGraphNode): boolean {
  return (
    node.inputs.some(
      (_, slot) => slotFloatingLinks(graph, 'input', node.id, slot).length
    ) ||
    node.outputs.some(
      (_, slot) => slotFloatingLinks(graph, 'output', node.id, slot).length
    )
  )
}

function skipReason(
  graph: LGraph,
  node: LGraphNode
): ExpressionFoldSkipReason | undefined {
  if (node.mode !== LGraphEventMode.ALWAYS) return 'bypassed'
  if (node.removable === false || node.block_delete || node.ignore_remove)
    return 'locked'
  if (hasFloatingLink(graph, node)) return 'floatingLink'
  const inputs = inputLinks(graph, node)
  if (
    inputs.some((link) => link.origin_id === SUBGRAPH_INPUT_ID) ||
    allOutputLinks(graph, node).some(
      (link) => link.target_id === SUBGRAPH_OUTPUT_ID
    )
  )
    return 'subgraphIO'
  if (inputs.some((link) => graph.getNodeById(link.origin_id)?.isVirtualNode))
    return 'virtualSource'
  return undefined
}

function createFolder(graph: LGraph, rule: ExpressionFoldRule) {
  const { target, templates } = rule

  function covers(node: LGraphNode): boolean {
    if (!Object.hasOwn(templates, node.type)) return false
    const { pack } = templates[node.type]
    return pack === undefined || isInstalledFrom(node, pack)
  }

  function templateOf(node: LGraphNode): ExpressionTemplate | undefined {
    if (!covers(node)) return undefined
    const { template } = templates[node.type]
    return typeof template === 'function' ? template(node) : template
  }

  function skipReasonOf(
    node: LGraphNode
  ): ExpressionFoldSkipReason | undefined {
    return (
      skipReason(graph, node) ??
      (templateOf(node) ? undefined : 'unsupportedOperation')
    )
  }

  function foldableTemplate(node: LGraphNode): ExpressionTemplate | undefined {
    return skipReason(graph, node) ? undefined : templateOf(node)
  }

  function soleConsumer(node: LGraphNode): LGraphNode | undefined {
    const links = allOutputLinks(graph, node)
    const consumers = new Set(links.map((link) => link.target_id))
    if (consumers.size !== 1) return undefined
    const consumer = graph.getNodeById(links[0].target_id)
    const template = consumer && foldableTemplate(consumer)
    if (!template) return undefined
    const folded = new Set(templateInputs(template.expression))
    return links.every((link) =>
      folded.has(consumer.inputs[link.target_slot]?.name)
    )
      ? consumer
      : undefined
  }

  function rootOf(node: LGraphNode): LGraphNode {
    const visited = new Set([node])
    let root = node
    for (;;) {
      const next = soleConsumer(root)
      if (!next || visited.has(next)) return root
      visited.add(next)
      root = next
    }
  }

  function sourceType(link: LLink): ISlotType | undefined {
    return graph.getNodeById(link.origin_id)?.outputs[link.origin_slot]?.type
  }

  function variableFor(link: LLink, fold: Fold): Folded {
    if (!target.accepts(sourceType(link))) return refused('unsupportedSource')
    const source = `${link.origin_id}:${link.origin_slot}`
    const known = fold.names.get(source)
    if (known !== undefined) return written(target.variable(known))
    const name = target.variables.at(fold.names.size)
    if (name === undefined) return refused('tooManyInputs')
    fold.names.set(source, name)
    fold.inputs.push({
      link,
      target: { key: foldedKey, input: `${target.inputGroup}.${name}` }
    })
    return written(target.variable(name))
  }

  function literalFor(node: LGraphNode, name: string, slot: number): Folded {
    const value = node.widgets?.find((widget) => widget.name === name)?.value
    const literal = target.literal(value, node.inputs[slot]?.type)
    return literal === undefined
      ? refused('unsupportedValue')
      : written(literal)
  }

  function foldInput(node: LGraphNode, name: string, fold: Fold): Folded {
    const slot = node.inputs.findIndex((input) => input.name === name)
    const link = slot === -1 ? undefined : inputLink(graph, node.id, slot)
    if (!link) return literalFor(node, name, slot)
    const origin = graph.getNodeById(link.origin_id)
    const template = origin && foldableTemplate(origin)
    return template && soleConsumer(origin) === node
      ? foldNode(origin, template, fold)
      : variableFor(link, fold)
  }

  function foldNode(
    node: LGraphNode,
    template: ExpressionTemplate,
    fold: Fold
  ): Folded {
    fold.region.add(node)
    const pieces = template.expression.split(placeholder)
    let text = ''
    for (const [index, piece] of pieces.entries()) {
      if (index % 2 === 0) {
        text += piece
        continue
      }
      const folded = foldInput(node, piece, fold)
      if (!folded.ok) return folded
      text += target.embed(folded.text, pieces[index - 1], pieces[index + 1])
    }
    return written(text)
  }

  function rewriteFrom(
    root: LGraphNode
  ):
    | { ok: true; rewrite: GraphRewrite }
    | { ok: false; reason: ExpressionFoldSkipReason } {
    const template = foldableTemplate(root)
    if (!template) return { ok: false, reason: 'unsupportedOperation' }
    const fold: Fold = { region: new Set(), names: new Map(), inputs: [] }
    const folded = foldNode(root, template, fold)
    if (!folded.ok) return folded
    if (fold.inputs.length < target.minInputs)
      return { ok: false, reason: 'noLinkedInput' }
    return {
      ok: true,
      rewrite: {
        remove: [...fold.region],
        add: [
          {
            key: foldedKey,
            type: target.type,
            pos: [root.pos[0], root.pos[1]],
            widgets: { [target.expressionWidget]: folded.text }
          }
        ],
        rewire: [
          ...fold.inputs,
          ...allOutputLinks(graph, root).map((link) => ({
            link,
            origin: { key: foldedKey, slot: template.output }
          }))
        ]
      }
    }
  }

  return { covers, skipReasonOf, rootOf, rewriteFrom }
}

/**
 * Plans one rewrite per chain of the rule's nodes reachable from `nodes`: each chain, or node on its own,
 * becomes a single target node whose expression combines it. Lists the nodes it cannot fold, with the reason.
 */
export function planExpressionFold(
  graph: LGraph,
  nodes: Iterable<LGraphNode>,
  rule: ExpressionFoldRule
): ExpressionFoldPlan {
  const folder = createFolder(graph, rule)
  const plan: ExpressionFoldPlan = { rewrites: [], skipped: [] }
  const roots = new Set<LGraphNode>()
  for (const node of nodes) {
    if (node.graph !== graph || !folder.covers(node)) continue
    const reason = folder.skipReasonOf(node)
    if (reason) plan.skipped.push({ node, reason })
    else roots.add(folder.rootOf(node))
  }
  for (const root of roots) {
    const planned = folder.rewriteFrom(root)
    if (planned.ok) plan.rewrites.push(planned.rewrite)
    else plan.skipped.push({ node: root, reason: planned.reason })
  }
  return plan
}
