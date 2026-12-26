import type {
  ISlotType,
  LGraph,
  LGraphNode,
} from '@/lib/litegraph/src/litegraph'
import type { LLink } from '@/lib/litegraph/src/LLink'
import { inputLink, outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import { rewriteBlocker } from '@/platform/graphRepair/graphRewrite'
import type {
  ExistingInput,
  GraphRewrite,
  RewriteBlocker,
  RewriteNode,
} from '@/platform/graphRepair/graphRewrite'
import { isInstalledFrom } from '@/platform/graphRepair/packIdentity'

/** A node's result in the target's syntax, with `{name}` standing for the node's input of that name. */
export interface ExpressionTemplate {
  expression: string
  /** The target output that carries the result. */
  output: string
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

type ExpressionFoldSkipReason =
  | RewriteBlocker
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

type Inspection =
  | { kind: 'unmatched' }
  | { kind: 'refused'; reason: ExpressionFoldSkipReason }
  | { kind: 'foldable'; template: ExpressionTemplate }

interface Fold {
  region: Set<LGraphNode>
  names: Map<string, string>
  inputs: { from: ExistingInput; input: string | null }[]
}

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
  const inspections = new Map<LGraphNode, Inspection>()

  function inspect(node: LGraphNode): Inspection {
    if (!Object.hasOwn(templates, node.type)) return { kind: 'unmatched' }
    const { packs, template } = templates[node.type]
    if (packs !== undefined && !isInstalledFrom(node, packs))
      return { kind: 'unmatched' }
    const reason = rewriteBlocker(graph, node)
    if (reason) return { kind: 'refused', reason }
    const resolved = typeof template === 'function' ? template(node) : template
    if (typeof resolved === 'string')
      return { kind: 'refused', reason: resolved }
    if (target.minInputs > 0 && !inputLinks(graph, node).length)
      return { kind: 'refused', reason: 'noLinkedInput' }
    return { kind: 'foldable', template: resolved }
  }

  function resolve(node: LGraphNode): Inspection {
    const known = inspections.get(node)
    if (known) return known
    const inspection = inspect(node)
    inspections.set(node, inspection)
    return inspection
  }

  function soleReader(node: LGraphNode): LGraphNode | undefined {
    const links = allOutputLinks(graph, node)
    if (links.length !== 1) return undefined
    const [link] = links
    const reader = graph.getNodeById(link.target_id)
    if (!reader) return undefined
    const inspection = resolve(reader)
    if (inspection.kind !== 'foldable') return undefined
    const input = reader.inputs[link.target_slot]?.name
    const reads = templateInputs(inspection.template.expression).filter(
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

  function variableFor(link: LLink, from: ExistingInput, fold: Fold): Folded {
    if (!target.accepts(sourceType(link))) return refused('unsupportedSource')
    const source = `${link.origin_id}:${link.origin_slot}`
    const known = fold.names.get(source)
    const name = known ?? target.variables.at(fold.names.size)
    if (name === undefined) return refused('tooManyInputs')
    if (!fold.inputs.some((input) => input.from.slot === from.slot))
      fold.inputs.push({
        from,
        input: known === undefined ? `${target.inputGroup}.${name}` : null,
      })
    fold.names.set(source, name)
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
    if (origin) {
      if (fold.region.has(origin)) return refused('cycle')
      const inspection = resolve(origin)
      if (inspection.kind === 'foldable' && soleReader(origin) === node)
        return foldNode(origin, inspection.template, fold)
    }
    return variableFor(link, { node, slot: node.inputs[slot] }, fold)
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
    const inspection = resolve(root)
    if (inspection.kind !== 'foldable')
      return { ok: false, reason: 'unsupportedOperation', chain: [root] }
    const { template } = inspection
    const fold: Fold = { region: new Set(), names: new Map(), inputs: [] }
    const folded = foldNode(root, template, fold)
    const chain = [...fold.region]
    if (!folded.ok) return { ...folded, chain }
    if (feedsItself(graph, fold.region))
      return { ok: false, reason: 'cycle', chain }
    if (fold.names.size < target.minInputs)
      return { ok: false, reason: 'noLinkedInput', chain }
    const replacement: RewriteNode = {
      type: target.type,
      pos: [root.pos[0], root.pos[1]],
      widgets: { [target.expressionWidget]: folded.text },
    }
    return {
      ok: true,
      rewrite: {
        remove: chain,
        nodes: [replacement],
        inputs: fold.inputs.map(({ from, input }) => ({
          from,
          to: input === null ? null : { node: replacement, input },
        })),
        outputs: root.outputs.map((slot) => ({
          from: { node: root, slot },
          to: { node: replacement, output: template.output },
        })),
      },
    }
  }

  return { resolve, rootOf, rewriteFrom }
}

function inputSources(graph: LGraph, rewrite: GraphRewrite): LGraphNode[] {
  return (rewrite.inputs ?? []).flatMap(({ from }) => {
    const slot = from.node.inputs.indexOf(from.slot)
    const link = inputLink(graph, from.node.id, slot)
    return link ? (graph.getNodeById(link.origin_id) ?? []) : []
  })
}

export function planExpressionFold(
  graph: LGraph,
  nodes: Iterable<LGraphNode>,
  rule: ExpressionFoldRule,
): ExpressionFoldPlan {
  const folder = createFolder(graph, rule)
  const plan: ExpressionFoldPlan = { rewrites: [], skipped: [] }
  const roots = new Set<LGraphNode>()
  for (const node of nodes) {
    if (node.graph !== graph) continue
    const inspection = folder.resolve(node)
    if (inspection.kind === 'unmatched') continue
    if (inspection.kind === 'refused')
      plan.skipped.push({ node, reason: inspection.reason })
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
