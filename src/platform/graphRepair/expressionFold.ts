import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LGraphEventMode } from '@/lib/litegraph/src/litegraph'
import type { LLink } from '@/lib/litegraph/src/LLink'
import { slotFloatingLinks } from '@/lib/litegraph/src/LLink'
import { inputLink, outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import type {
  GraphRewrite,
  RewiredLink,
} from '@/platform/graphRepair/graphRewrite'

interface ExpressionTarget {
  type: string
  expressionWidget: string
  inputGroup: string
  variables: readonly string[]
  variable(name: string): string
  literal(value: unknown): string | undefined
}

/** Node types that each read as an expression over their inputs, and the node that can hold several combined. */
export interface ExpressionFoldRule {
  target: ExpressionTarget
  /** By node type: its result in the target's syntax, with `{name}` standing for the node's input of that name. */
  templates: Readonly<Record<string, string>>
}

export type ExpressionFoldSkipReason =
  | 'bypassed'
  | 'locked'
  | 'floatingLink'
  | 'subgraphIO'
  | 'virtualSource'
  | 'unsupportedValue'
  | 'tooManyInputs'
  | 'cycle'

export interface ExpressionFoldPlan {
  rewrites: GraphRewrite[]
  skipped: { node: LGraphNode; reason: ExpressionFoldSkipReason }[]
}

type Part = string | LLink
interface Refusal {
  ok: false
  reason: ExpressionFoldSkipReason
}
type Folded = { ok: true; parts: Part[] } | Refusal

const foldedKey = 'folded'
const placeholder = /\{(\w+)\}/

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

  function hasTemplate(node: LGraphNode): boolean {
    return Object.hasOwn(templates, node.type)
  }

  function isFoldable(node: LGraphNode): boolean {
    return hasTemplate(node) && !skipReason(graph, node)
  }

  function soleReader(node: LGraphNode): LGraphNode | undefined {
    const links = allOutputLinks(graph, node)
    if (links.length !== 1) return undefined
    const [link] = links
    const reader = graph.getNodeById(link.target_id)
    if (!reader || !isFoldable(reader)) return undefined
    const input = reader.inputs[link.target_slot]?.name
    const reads = templateInputs(templates[reader.type]).filter(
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

  function foldInput(
    node: LGraphNode,
    name: string,
    chain: Set<LGraphNode>,
  ): Folded {
    const slot = node.inputs.findIndex((input) => input.name === name)
    const link = slot === -1 ? undefined : inputLink(graph, node.id, slot)
    if (!link) {
      const value = node.widgets?.find((widget) => widget.name === name)?.value
      const literal = target.literal(value)
      return literal === undefined
        ? { ok: false, reason: 'unsupportedValue' }
        : { ok: true, parts: [literal] }
    }
    const origin = graph.getNodeById(link.origin_id)
    if (origin && chain.has(origin)) return { ok: false, reason: 'cycle' }
    return origin && isFoldable(origin) && soleReader(origin) === node
      ? foldNode(origin, chain)
      : { ok: true, parts: [link] }
  }

  function foldNode(node: LGraphNode, chain: Set<LGraphNode>): Folded {
    chain.add(node)
    const pieces = templates[node.type]
      .split(placeholder)
      .map((piece, index): Folded =>
        index % 2 === 0
          ? { ok: true, parts: [piece] }
          : foldInput(node, piece, chain),
      )
    return (
      pieces.find((piece): piece is Refusal => !piece.ok) ?? {
        ok: true,
        parts: pieces.flatMap((piece) => (piece.ok ? piece.parts : [])),
      }
    )
  }

  function writeExpression(
    parts: readonly Part[],
  ): { expression: string; inputs: RewiredLink[] } | undefined {
    const names = new Map<string, string>()
    const inputs: RewiredLink[] = []
    const written: string[] = []
    for (const part of parts) {
      if (typeof part === 'string') {
        written.push(part)
        continue
      }
      const source = `${part.origin_id}:${part.origin_slot}`
      const name = names.get(source) ?? target.variables.at(names.size)
      if (name === undefined) return undefined
      if (!names.has(source)) {
        names.set(source, name)
        inputs.push({
          link: part,
          target: { key: foldedKey, input: `${target.inputGroup}.${name}` },
        })
      }
      written.push(target.variable(name))
    }
    return { expression: written.join(''), inputs }
  }

  function rewriteFrom(
    root: LGraphNode,
  ): { ok: true; rewrite: GraphRewrite } | (Refusal & { chain: LGraphNode[] }) {
    const chain = new Set<LGraphNode>()
    const folded = foldNode(root, chain)
    if (!folded.ok) return { ...folded, chain: [...chain] }
    if (feedsItself(graph, chain))
      return { ok: false, reason: 'cycle', chain: [...chain] }
    const written = writeExpression(folded.parts)
    if (!written)
      return { ok: false, reason: 'tooManyInputs', chain: [...chain] }
    return {
      ok: true,
      rewrite: {
        remove: [...chain],
        add: [
          {
            key: foldedKey,
            type: target.type,
            pos: [root.pos[0], root.pos[1]],
            widgets: { [target.expressionWidget]: written.expression },
          },
        ],
        rewire: [
          ...written.inputs,
          ...allOutputLinks(graph, root).map((link) => ({
            link,
            origin: { key: foldedKey, slot: 0 },
          })),
        ],
      },
    }
  }

  return { hasTemplate, rootOf, rewriteFrom }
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
    if (node.graph !== graph || !folder.hasTemplate(node)) continue
    const reason = skipReason(graph, node)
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
