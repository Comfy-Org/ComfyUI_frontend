import type { LGraph, LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { z } from 'zod'

import { mutateLink } from '@/lib/litegraph/src/canvas/linkVisibility'
import type { LinkMutationHost } from '@/lib/litegraph/src/canvas/linkVisibility'
import { inputLink } from '@/lib/litegraph/src/node/slotLinks'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'

import {
  addName,
  canHoldOutputName,
  defaultOutputLabel,
  getOutputLabels
} from './namedOutputs'
import type { SlotRef } from './namedOutputs'

/** Why a Use Everywhere broadcaster stays after conversion. */
export type UseEverywhereSkipReason =
  | 'inactive'
  | 'unrecorded'
  | 'stale'
  | 'subgraphBoundary'
  | 'unnamable'
  | 'refused'

const zRecordedNodeId = z
  .union([z.number(), z.string()])
  .transform((id) => toNodeId(id))

const zRecordedLinks = z.array(
  z.object({
    controller: zRecordedNodeId,
    upstream: zRecordedNodeId,
    upstream_slot: z.number(),
    downstream: zRecordedNodeId,
    downstream_slot: z.number()
  })
)

type RecordedLink = z.infer<typeof zRecordedLinks>[number]

interface Broadcast {
  label: string
  source: SlotRef
  targets: SlotRef[]
}

type BroadcastPlan =
  | { broadcasts: Broadcast[] }
  | { reason: UseEverywhereSkipReason }

const subgraphIoNodes = new Set<NodeId>([toNodeId(-10), toNodeId(-20)])

function broadcastsOwnOutputs(node: LGraphNode): boolean {
  return node.properties.ue_convert === true
}

function isRelay(node: LGraphNode): boolean {
  return (
    node.type.startsWith('Anything Everywhere') ||
    node.type === 'Prompts Everywhere' ||
    node.type === 'Seed Everywhere'
  )
}

function isBroadcaster(node: LGraphNode): boolean {
  return isRelay(node) || broadcastsOwnOutputs(node)
}

function recordedLinks(graph: LGraph): RecordedLink[] | undefined {
  return zRecordedLinks.safeParse(graph.extra.ue_links).data
}

function temporaryLinkIds(graph: LGraph): Set<string> {
  const ids = z.array(z.number()).safeParse(graph.extra.links_added_by_ue)
  return new Set((ids.data ?? []).map(String))
}

function slotKey(nodeId: NodeId, slot: number): string {
  return `${nodeId}:${slot}`
}

function relayedSources(graph: LGraph, node: LGraphNode) {
  return node.inputs.flatMap((input, slot) => {
    const link = inputLink(graph, node.id, slot)
    if (!link) return []
    const origin = graph.getNodeById(link.origin_id)
    return [
      {
        originId: link.origin_id,
        source: origin && { node: origin, slot: link.origin_slot },
        label: input.label
      }
    ]
  })
}

function sourcesOf(graph: LGraph, node: LGraphNode, recorded: RecordedLink[]) {
  if (!broadcastsOwnOutputs(node))
    return relayedSources(graph, node).map(({ originId, source, label }) => ({
      originId,
      source,
      label: source && (getOutputLabels(graph, source)[0] ?? label)
    }))
  const slots = new Set(recorded.map(({ upstream_slot }) => upstream_slot))
  return [...slots].map((slot) => ({
    originId: node.id,
    source: { node, slot },
    label: undefined
  }))
}

function unwiredTarget(
  graph: LGraph,
  temporary: Set<string>,
  { downstream, downstream_slot }: RecordedLink
): SlotRef | undefined {
  const node = graph.getNodeById(downstream)
  if (!node?.inputs[downstream_slot]) return undefined
  const link = inputLink(graph, node.id, downstream_slot)
  return !link || temporary.has(String(link.id))
    ? { node, slot: downstream_slot }
    : undefined
}

function canFeed(source: SlotRef, target: SlotRef): boolean {
  return source.node.canConnectTo(
    target.node,
    target.node.inputs[target.slot],
    source.node.outputs[source.slot]
  )
}

type Sources = ReturnType<typeof sourcesOf>

function crossesBoundary(sources: Sources, recorded: RecordedLink[]): boolean {
  return (
    sources.some(({ originId }) => subgraphIoNodes.has(originId)) ||
    recorded.some(({ downstream }) => subgraphIoNodes.has(downstream))
  )
}

function namedSources(
  graph: LGraph,
  sources: Sources
): Map<string, Broadcast> | UseEverywhereSkipReason {
  const broadcasts = new Map<string, Broadcast>()
  for (const { source, label } of sources) {
    if (!source) return 'stale'
    if (!canHoldOutputName(source.node)) return 'unnamable'
    broadcasts.set(slotKey(source.node.id, source.slot), {
      label: label ?? defaultOutputLabel(graph, source),
      source,
      targets: []
    })
  }
  return broadcasts
}

function assignTargets(
  graph: LGraph,
  broadcasts: Map<string, Broadcast>,
  recorded: RecordedLink[]
): boolean {
  const temporary = temporaryLinkIds(graph)
  return recorded.every((entry) => {
    const broadcast = broadcasts.get(
      slotKey(entry.upstream, entry.upstream_slot)
    )
    const target = broadcast && unwiredTarget(graph, temporary, entry)
    if (broadcast && target) broadcast.targets.push(target)
    return !!broadcast && (!target || canFeed(broadcast.source, target))
  })
}

function planBroadcasts(graph: LGraph, node: LGraphNode): BroadcastPlan {
  if (node.mode !== LGraphEventMode.ALWAYS) return { reason: 'inactive' }
  const recorded = recordedLinks(graph)?.filter(
    ({ controller }) => controller === node.id
  )
  if (!recorded) return { reason: 'unrecorded' }
  const sources = sourcesOf(graph, node, recorded)
  if (crossesBoundary(sources, recorded)) return { reason: 'subgraphBoundary' }
  const broadcasts = namedSources(graph, sources)
  if (typeof broadcasts === 'string') return { reason: broadcasts }
  return assignTargets(graph, broadcasts, recorded)
    ? { broadcasts: [...broadcasts.values()] }
    : { reason: 'stale' }
}

function connectTarget(
  graph: LGraph,
  source: SlotRef,
  target: SlotRef,
  name: string
): boolean {
  source.node.connectSlots(
    source.node.outputs[source.slot],
    target.node,
    target.node.inputs[target.slot],
    undefined
  )
  const link = inputLink(graph, target.node.id, target.slot)
  if (link?.origin_id !== source.node.id || link.origin_slot !== source.slot)
    return false
  if (canHoldOutputName(target.node))
    useLinkPresentationStore().patch(graphScopeOf(graph), link.id, {
      hidden: true,
      label: name
    })
  return true
}

function applyBroadcasts(
  graph: LGraph,
  node: LGraphNode,
  broadcasts: Broadcast[]
): boolean {
  const connected = broadcasts.every(({ label, source, targets }) => {
    const name = addName(graph, source, label)
    return targets
      .map((target) => connectTarget(graph, source, target, name))
      .every(Boolean)
  })
  if (!connected) return false
  if (broadcastsOwnOutputs(node)) delete node.properties.ue_convert
  else graph.remove(node)
  return true
}

function broadcastersIn(root: LGraph) {
  return [root, ...root.subgraphs.values()].flatMap((graph) =>
    graph.nodes.filter(isBroadcaster).map((node) => ({ graph, node }))
  )
}

function plannedIn(root: LGraph, scope?: readonly LGraphNode[]) {
  return broadcastersIn(root).flatMap(({ graph, node }) => {
    if (scope && !scope.includes(node)) return []
    const plan = planBroadcasts(graph, node)
    return 'broadcasts' in plan
      ? [{ graph, node, broadcasts: plan.broadcasts }]
      : []
  })
}

/** The Use Everywhere nodes and nodes broadcasting their own outputs in the workflow, limited to the scope nodes when given. */
export function useEverywhereNodesIn(
  root: LGraph,
  scope?: readonly LGraphNode[]
): LGraphNode[] {
  return broadcastersIn(root)
    .map(({ node }) => node)
    .filter((node) => !scope || scope.includes(node))
}

/** Why a broadcaster that conversion left in place stayed. */
export function useEverywhereSkipReason(
  node: LGraphNode
): UseEverywhereSkipReason {
  const plan = node.graph && planBroadcasts(node.graph, node)
  return plan && 'reason' in plan ? plan.reason : 'refused'
}

/** How many broadcasters {@link convertUseEverywhereToNamedLinks} would convert, limited to the scope nodes when given. */
export function countConvertibleUseEverywhereNodes(
  root: LGraph,
  scope?: readonly LGraphNode[]
): number {
  return plannedIn(root, scope).length
}

/**
 * Replaces each Use Everywhere broadcast with a named source output and hidden links to the inputs its graph's `ue_links` record says it feeds, as one undo step.
 * Use Everywhere nodes are removed and nodes broadcasting their own outputs stop; see {@link UseEverywhereSkipReason} for those that stay.
 */
export function convertUseEverywhereToNamedLinks(
  host: LinkMutationHost,
  root: LGraph,
  scope?: readonly LGraphNode[]
): boolean {
  const planned = plannedIn(root, scope)
  if (!planned.length) return false
  let converted = 0
  mutateLink(host, () => {
    for (const { graph, node, broadcasts } of planned)
      if (applyBroadcasts(graph, node, broadcasts)) converted++
  })
  return converted > 0
}
