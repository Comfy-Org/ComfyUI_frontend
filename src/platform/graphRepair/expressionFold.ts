import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'
import type {
  ISlotType,
  LGraph,
  LGraphNode,
} from '@/lib/litegraph/src/litegraph'
import { LGraphEventMode } from '@/lib/litegraph/src/litegraph'
import type { LLink } from '@/lib/litegraph/src/LLink'
import { slotFloatingLinks } from '@/lib/litegraph/src/LLink'
import { inputLink, outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import type {
  GraphRewrite,
  RewiredLink,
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
  | ((node: LGraphNode) => ExpressionTemplate | ExpressionFoldSkipReason)

export interface FoldableNodeType {
  /** The folders under custom_nodes a pack that defines the type installs to; omitted for a core node. */
  packs?: readonly string[]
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
  | 'linkedOperation'
  | 'unsupportedSource'
  | 'unsupportedValue'
  | 'noLinkedInput'
  | 'tooManyInputs'
  | 'cycle'

export interface ExpressionFoldPlan {
  rewrites: GraphRewrite[]
  skipped: { node: LGraphNode; reason: ExpressionFoldSkipReason }[]
}

interface Refusal {
  ok: false
  reason: ExpressionFoldSkipReason
}
type Folded = { ok: true; text: string } | Refusal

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

function refused(reason: ExpressionFoldSkipReason): Refusal {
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
      (_, slot) => slotFloatingLinks(graph, 'input', node.id, slot).length,
    ) ||
    node.outputs.some(
      (_, slot) => slotFloatingLinks(graph, 'output', node.id, slot).length,
    )
  )
}

function skipReason(
  graph: LGraph,
  node: LGraphNode,
): ExpressionFoldSkipReason | undefined {
  if (node.mode !== LGraphEventMode.ALWAYS) return 'bypassed'
  if (node.removable === false || node.block_delete || node.ignore_remove)
    return 'locked'
  if (hasFloatingLink(graph, node)) return 'floatingLink'
  const inputs = inputLinks(graph, node)
  if (
    inputs.some((link) => link.origin_id === SUBGRAPH_INPUT_ID) ||
    allOutputLinks(graph, node).some(
      (link) => link.target_id === SUBGRAPH_OUTPUT_ID,
    )
  )
    return 'subgraphIO'
  if (inputs.some((link) => graph.getNodeById(link.origin_id)?.isVirtualNode))
    return 'virtualSource'
  return undefined
}

function sourceNodes(graph: LGraph, node: LGraphNode): LGraphNode[] {
  return inputLinks(graph, node).flatMap(
    (link) => graph.getNodeById(link.origin_id) ?? [],
  )
}

function feedsItself(graph: LGraph, members: ReadonlySet<LGraphNode>): boolean {
  const seen = new Set<LGraphNode>()
  const pending = [...members]
    .flatMap((node) => sourceNodes(graph, node))
    .filter((source) => !members.has(source))
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (members.has(node)) return true
    if (seen.has(node)) continue
    seen.add(node)
    pending.push(...sourceNodes(graph, node))
  }
  return false
}

function createFolder(graph: LGraph, rule: ExpressionFoldRule) {
  const { target, templates } = rule

  function covers(node: LGraphNode): boolean {
    if (!Object.hasOwn(templates, node.type)) return false
    const { packs } = templates[node.type]
    return packs === undefined || isInstalledFrom(node, packs)
  }

  function templateOrReason(
    node: LGraphNode,
  ): ExpressionTemplate | ExpressionFoldSkipReason {
    const { template } = templates[node.type]
    return typeof template === 'function' ? template(node) : template
  }

  function templateOf(node: LGraphNode): ExpressionTemplate | undefined {
    if (!covers(node)) return undefined
    const template = templateOrReason(node)
    return typeof template === 'string' ? undefined : template
  }

  function skipReasonOf(
    node: LGraphNode,
  ): ExpressionFoldSkipReason | undefined {
    const reason = skipReason(graph, node)
    if (reason) return reason
    const template = templateOrReason(node)
    if (typeof template === 'string') return template
    if (target.minInputs > 0 && !inputLinks(graph, node).length)
      return 'noLinkedInput'
    return undefined
  }

  function foldableTemplate(node: LGraphNode): ExpressionTemplate | undefined {
    return covers(node) && !skipReasonOf(node) ? templateOf(node) : undefined
  }

  function soleReader(node: LGraphNode): LGraphNode | undefined {
    const links = allOutputLinks(graph, node)
    if (links.length !== 1) return undefined
    const [link] = links
    const reader = graph.getNodeById(link.target_id)
    const template = reader && foldableTemplate(reader)
    if (!template) return undefined
    const input = reader.inputs[link.target_slot]?.name
    const reads = templateInputs(template.expression).filter(
      (name) => name === input,
    )
    return reads.length === 1 ? reader : undefined
  }

  const rootByNode = new Map<LGraphNode, LGraphNode>()

  function rootOf(node: LGraphNode): LGraphNode {
    const walked = new Set([node])
    let root = node
    for (;;) {
      const next = rootByNode.get(root) ?? soleReader(root)
      if (!next || walked.has(next)) break
      walked.add(next)
      root = next
    }
    for (const member of walked) rootByNode.set(member, root)
    return root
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
      target: { key: foldedKey, input: `${target.inputGroup}.${name}` },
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
    if (origin && fold.region.has(origin)) return refused('cycle')
    const template = origin && foldableTemplate(origin)
    return template && soleReader(origin) === node
      ? foldNode(origin, template, fold)
      : variableFor(link, fold)
  }

  function foldNode(
    node: LGraphNode,
    template: ExpressionTemplate,
    fold: Fold,
  ): Folded {
    fold.region.add(node)
    const pieces = template.expression.split(placeholder)
    let text = ''
    let refusal: Refusal | undefined
    for (const [index, piece] of pieces.entries()) {
      if (index % 2 === 0) {
        text += piece
        continue
      }
      const folded = foldInput(node, piece, fold)
      if (folded.ok)
        text += target.embed(folded.text, pieces[index - 1], pieces[index + 1])
      else refusal ??= folded
    }
    return refusal ?? written(text)
  }

  function rewriteFrom(
    root: LGraphNode,
  ): { ok: true; rewrite: GraphRewrite } | (Refusal & { chain: LGraphNode[] }) {
    const template = foldableTemplate(root)
    if (!template)
      return { ok: false, reason: 'unsupportedOperation', chain: [root] }
    const fold: Fold = { region: new Set(), names: new Map(), inputs: [] }
    const folded = foldNode(root, template, fold)
    const chain = [...fold.region]
    if (!folded.ok) return { ...folded, chain }
    if (feedsItself(graph, fold.region))
      return { ok: false, reason: 'cycle', chain }
    if (fold.inputs.length < target.minInputs)
      return { ok: false, reason: 'noLinkedInput', chain }
    return {
      ok: true,
      rewrite: {
        remove: chain,
        add: [
          {
            key: foldedKey,
            type: target.type,
            pos: [root.pos[0], root.pos[1]],
            widgets: { [target.expressionWidget]: folded.text },
          },
        ],
        rewire: [
          ...fold.inputs,
          ...allOutputLinks(graph, root).map((link) => ({
            link,
            origin: { key: foldedKey, slot: template.output },
          })),
        ],
      },
    }
  }

  return { covers, skipReasonOf, rootOf, rewriteFrom }
}

function inputSources(graph: LGraph, rewrite: GraphRewrite): LGraphNode[] {
  return rewrite.rewire.flatMap((rewired) =>
    'target' in rewired
      ? (graph.getNodeById(rewired.link.origin_id) ?? [])
      : [],
  )
}

/**
 * Plans one rewrite per chain of the rule's nodes reachable from `nodes`: each chain, or node on its own,
 * becomes a single target node whose expression combines it. A rewrite comes after the rewrites that feed it.
 * Lists every node it leaves unchanged, with the reason. A node in a loop of links is one of them.
 */
export function planExpressionFold(
  graph: LGraph,
  nodes: Iterable<LGraphNode>,
  rule: ExpressionFoldRule,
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
  const settled = new Set<LGraphNode>()
  function planUpstreamFirst(root: LGraphNode) {
    if (settled.has(root)) return
    const planned = folder.rewriteFrom(root)
    const chain = planned.ok ? planned.rewrite.remove : planned.chain
    for (const node of chain) settled.add(node)
    if (!planned.ok) {
      const { reason } = planned
      plan.skipped.push(...chain.map((node) => ({ node, reason })))
      return
    }
    for (const source of inputSources(graph, planned.rewrite))
      if (roots.has(source)) planUpstreamFirst(source)
    plan.rewrites.push(planned.rewrite)
  }
  for (const root of roots) planUpstreamFirst(root)
  return plan
}
