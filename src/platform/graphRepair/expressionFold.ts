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

export interface ExpressionFoldPlan {
  rewrites: GraphRewrite[]
  skipped: { node: LGraphNode; reason: ExpressionFoldSkipReason }[]
}

type Part = string | LLink
type Folded =
  | { ok: true; parts: Part[] }
  | { ok: false; reason: ExpressionFoldSkipReason }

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

function createFolder(graph: LGraph, rule: ExpressionFoldRule) {
  const { target, templates } = rule

  function hasTemplate(node: LGraphNode): boolean {
    return Object.hasOwn(templates, node.type)
  }

  function isFoldable(node: LGraphNode): boolean {
    return hasTemplate(node) && !skipReason(graph, node)
  }

  function soleConsumer(node: LGraphNode): LGraphNode | undefined {
    const links = allOutputLinks(graph, node)
    const consumers = new Set(links.map((link) => link.target_id))
    if (consumers.size !== 1) return undefined
    const consumer = graph.getNodeById(links[0].target_id)
    if (!consumer || !isFoldable(consumer)) return undefined
    const folded = new Set(templateInputs(templates[consumer.type]))
    return links.every((link) =>
      folded.has(consumer.inputs[link.target_slot]?.name),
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

  function foldInput(
    node: LGraphNode,
    name: string,
    region: Set<LGraphNode>,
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
    return origin && isFoldable(origin) && soleConsumer(origin) === node
      ? foldNode(origin, region)
      : { ok: true, parts: [link] }
  }

  function foldNode(node: LGraphNode, region: Set<LGraphNode>): Folded {
    region.add(node)
    const parts: Part[] = []
    for (const [index, piece] of templates[node.type]
      .split(placeholder)
      .entries()) {
      if (index % 2 === 0) {
        parts.push(piece)
        continue
      }
      const folded = foldInput(node, piece, region)
      if (!folded.ok) return folded
      parts.push(...folded.parts)
    }
    return { ok: true, parts }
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
  ):
    | { ok: true; rewrite: GraphRewrite }
    | { ok: false; reason: ExpressionFoldSkipReason } {
    const region = new Set<LGraphNode>()
    const folded = foldNode(root, region)
    if (!folded.ok) return folded
    const written = writeExpression(folded.parts)
    if (!written) return { ok: false, reason: 'tooManyInputs' }
    return {
      ok: true,
      rewrite: {
        remove: [...region],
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

/**
 * Plans one rewrite per chain of the rule's nodes reachable from `nodes`: each chain of two or more
 * becomes a single target node whose expression combines them. Lists the nodes it cannot fold, with the reason.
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
  for (const root of roots) {
    const planned = folder.rewriteFrom(root)
    if (!planned.ok) plan.skipped.push({ node: root, reason: planned.reason })
    else if (planned.rewrite.remove.length > 1)
      plan.rewrites.push(planned.rewrite)
  }
  return plan
}
