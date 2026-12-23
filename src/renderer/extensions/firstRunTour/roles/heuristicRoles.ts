import { resolveSubgraphInputTarget } from '@/core/graph/subgraph/resolveSubgraphInputTarget'
import type { LGraph } from '@/lib/litegraph/src/LGraph'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import {
  collectAllNodes,
  getExecutionIdByNode,
  isExecutionPathActive,
} from '@/utils/graphTraversalUtil'
import { filterOutputNodes } from '@/utils/nodeFilterUtil'

import { MEDIA_KIND_BY_SINK_TYPE } from './tourRolePins'
import type { TourMediaKind } from './tourRolePins'

interface HeuristicRoles {
  source: LGraphNode | null
  prompt: LGraphNode | null
  sink: LGraphNode | null
  mediaKind: TourMediaKind
}

const MEDIA_KIND_BY_SLOT_TYPE: Partial<Record<string, TourMediaKind>> = {
  IMAGE: 'image',
  VIDEO: 'video',
}

const DISQUALIFYING = ['negative', 'neg', 'system', 'undesired', 'avoid']

const ANTI_PROMPT = /\banti ?prompts?\b/

function disqualified(word: string): boolean {
  return DISQUALIFYING.includes(word) || word.startsWith('negative')
}

function readsAsAntiPrompt(label: string | undefined): boolean {
  return ANTI_PROMPT.test(labelWords(label).join(' '))
}

function labelWords(label: string | undefined): string[] {
  return (label ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean)
}

function slotType(slot: { type?: unknown }): string {
  return String(slot.type ?? '').toUpperCase()
}

function promptWidgets(node: LGraphNode) {
  return (node.widgets ?? []).filter(
    (widget) => widget.type === 'customtext' || widget.options.multiline,
  )
}

function consumerInputNames(nodes: LGraphNode[]): Map<LGraphNode, string[]> {
  const names = new Map<LGraphNode, string[]>()

  for (const consumer of nodes) {
    if (consumer.isVirtualNode) continue
    const inputs = consumer.inputs
    inputs.forEach((input, slot) => {
      const producer = consumer.getInputNode(slot)
      if (producer)
        names.set(producer, [...(names.get(producer) ?? []), input.name])
    })
  }

  return names
}

function exposedInputNames(nodes: LGraphNode[]): Map<LGraphNode, string[]> {
  const names = new Map<LGraphNode, string[]>()

  for (const host of nodes) {
    if (!host.isSubgraphNode()) continue

    for (const input of host.inputs) {
      const target = resolveSubgraphInputTarget(host, input.name)
      const inner = target && host.subgraph.getNodeById(target.nodeId)
      if (inner) names.set(inner, [...(names.get(inner) ?? []), input.name])
    }
  }

  return names
}

function promptScore(labels: string[], fedInputNames: string[]): number {
  const words = labels.flatMap(labelWords)
  const fed = fedInputNames.flatMap(labelWords)

  if ([...words, ...fed].some(disqualified)) return -1
  if ([...labels, ...fedInputNames].some(readsAsAntiPrompt)) return -1
  if (fed.includes('positive')) return 3
  if (words.includes('positive')) return 2
  if (words.includes('prompt')) return 1
  return 0
}

function findPrompt(nodes: LGraphNode[]): LGraphNode | null {
  const consumers = consumerInputNames(nodes)
  const exposed = exposedInputNames(nodes)

  const ranked = nodes
    .flatMap((node) => {
      if (node.isVirtualNode) return []
      const widgets = promptWidgets(node)
      if (!widgets.length) return []
      const fed = consumers.get(node) ?? []
      const shared = [node.title, ...(exposed.get(node) ?? [])]
      const scores = widgets.map((w) => promptScore([...shared, w.name], fed))
      return [{ node, score: Math.max(...scores) }]
    })
    .sort((a, b) => b.score - a.score)

  const best = ranked.at(0)
  const runnerUp = ranked.at(1)
  if (!best || best.score < 0) return null
  return !runnerUp || best.score > runnerUp.score ? best.node : null
}

function findSource(nodes: LGraphNode[]): LGraphNode | null {
  const sources = nodes.filter(
    (node) =>
      !node.isVirtualNode &&
      !node.inputs.some((input) => input.link != null) &&
      node.outputs.some((output) => slotType(output) === 'IMAGE'),
  )

  return sources.length === 1 ? sources[0] : null
}

function findSink(
  nodes: LGraphNode[],
): { node: LGraphNode; mediaKind: TourMediaKind } | null {
  const sinks = filterOutputNodes(nodes).flatMap((node) => {
    for (const input of node.inputs) {
      const slotKind = MEDIA_KIND_BY_SLOT_TYPE[slotType(input)]
      if (input.link == null || !slotKind) continue
      const mediaKind = MEDIA_KIND_BY_SINK_TYPE[node.type] ?? slotKind
      return [{ node, slotKind, mediaKind }]
    }
    return []
  })

  const first = sinks.at(0)
  if (!first) return null
  if (!sinks.every(({ slotKind }) => slotKind === first.slotKind)) return null
  return sinks.find(({ mediaKind }) => mediaKind === 'video') ?? first
}

export function heuristicRoles(graph: LGraph): HeuristicRoles | null {
  const active = collectAllNodes(graph).filter((node) => {
    const executionId = getExecutionIdByNode(graph, node)
    return executionId ? isExecutionPathActive(graph, executionId) : false
  })

  const sink = findSink(active)
  if (!sink) return null

  return {
    source: findSource(active),
    prompt: findPrompt(active),
    sink: sink.node,
    mediaKind: sink.mediaKind,
  }
}
