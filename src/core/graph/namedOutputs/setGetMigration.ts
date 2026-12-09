import type { LGraph, LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import { groupBy } from 'es-toolkit'

import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { Subgraph, SubgraphNode } from '@/lib/litegraph/src/litegraph'
import { mutateLink } from '@/lib/litegraph/src/canvas/linkVisibility'
import type { LinkMutationHost } from '@/lib/litegraph/src/canvas/linkVisibility'
import { inputLink, outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import type { SubgraphInput } from '@/lib/litegraph/src/subgraph/SubgraphInput'

import { addName, canHoldOutputName, connectGetter } from './namedOutputs'
import type { SlotRef } from './namedOutputs'

const SET_GET_FAMILIES = [
  { set: 'SetNode', get: 'GetNode' },
  { set: 'easy setNode', get: 'easy getNode' }
] as const

type SetGetFamily = (typeof SET_GET_FAMILIES)[number]

/** Why a Set/Get node stays after conversion. */
export type SetGetSkipReason =
  | 'unnamed'
  | 'unfed'
  | 'duplicate'
  | 'noSetter'
  | 'refused'

interface Conversion {
  promotions: Promotion[]
  work: { graph: LGraph; pairs: SetGetPair[] }[]
}

interface Promotion {
  subgraph: Subgraph
  name: string
  type: string
  inner: { getter: LGraphNode; target: SlotRef }[]
  instances: { graph: LGraph; node: SubgraphNode; pair: SetGetPair }[]
}

interface SetGetPair {
  name: string
  source: SlotRef
  removed: LGraphNode[]
  getters: SlotRef[]
  passthrough: SlotRef[]
}

function setGetName(node: LGraphNode): string {
  const value =
    node.widgets?.[0]?.value ?? node.last_serialization?.widgets_values?.[0]
  return typeof value === 'string' ? value : ''
}

function consumers(graph: LGraph, node: LGraphNode): SlotRef[] {
  return outputLinks(graph, node.id, 0).flatMap((link) => {
    const target = graph.getNodeById(link.target_id)
    return target ? [{ node: target, slot: link.target_slot }] : []
  })
}

function uniqueSetter(
  setters: LGraphNode[],
  name: string
): LGraphNode | undefined {
  const matching = setters.filter((setter) => setGetName(setter) === name)
  return matching.length === 1 ? matching[0] : undefined
}

function chainInput(
  graph: LGraph,
  family: SetGetFamily,
  setters: LGraphNode[],
  setter: LGraphNode,
  visited = new Set<LGraphNode>()
): { origin: LGraphNode; slot: number } | undefined {
  const link = inputLink(graph, setter.id, 0)
  const origin = link && graph.getNodeById(link.origin_id)
  if (!link || !origin || visited.has(setter)) return undefined
  visited.add(setter)
  const upstream =
    origin.type === family.get
      ? uniqueSetter(setters, setGetName(origin))
      : origin.type === family.set
        ? origin
        : undefined
  if (upstream) return chainInput(graph, family, setters, upstream, visited)
  return isSetGetNode(origin) ? undefined : { origin, slot: link.origin_slot }
}

function sourceOf(
  graph: LGraph,
  family: SetGetFamily,
  setters: LGraphNode[],
  setter: LGraphNode
): SlotRef | undefined {
  const input = chainInput(graph, family, setters, setter)
  return input && canHoldOutputName(input.origin)
    ? { node: input.origin, slot: input.slot }
    : undefined
}

function familyOf(node: LGraphNode): SetGetFamily | undefined {
  return SET_GET_FAMILIES.find(
    ({ set, get }) => node.type === set || node.type === get
  )
}

function isSetGetNode(node: LGraphNode): boolean {
  return familyOf(node) !== undefined
}

function scopedNames(
  family: SetGetFamily,
  scope: readonly LGraphNode[] | undefined
): ((name: string) => boolean) | undefined {
  if (!scope) return undefined
  const names = new Set(
    scope.filter((node) => familyOf(node) === family).map(setGetName)
  )
  return (name) => names.has(name)
}

/** The KJNodes and Easy-Use Set/Get nodes in the workflow, limited to the names of the scope nodes when given. */
export function setGetNodesIn(
  root: LGraph,
  scope?: readonly LGraphNode[]
): LGraphNode[] {
  return [root, ...root.subgraphs.values()].flatMap((graph) =>
    graph.nodes.filter((node) => {
      const family = familyOf(node)
      if (!family) return false
      return scopedNames(family, scope)?.(setGetName(node)) ?? true
    })
  )
}

/** Why a Set/Get node that conversion left in place stayed. */
export function setGetSkipReason(node: LGraphNode): SetGetSkipReason {
  const family = familyOf(node)
  const name = setGetName(node)
  const graph = node.graph
  if (!family || !graph || !name) return 'unnamed'
  const settersIn = (scope: LGraph) =>
    namesOf(scope, family.set)
      .filter((setter) => setGetName(setter) === name)
      .map((setter) => ({ scope, setter }))
  const local = settersIn(graph)
  const scopes =
    node.type === family.set || local.length
      ? [local]
      : instanceGraphs(graph).map(settersIn)
  if (scopes.some((setters) => setters.length > 1)) return 'duplicate'
  if (!scopes.length || scopes.some((setters) => !setters.length))
    return 'noSetter'
  return scopes.every(([{ scope, setter }]) =>
    chainInput(scope, family, namesOf(scope, family.set), setter)
  )
    ? 'refused'
    : 'unfed'
}

function instanceGraphs(subgraph: LGraph): LGraph[] {
  const root = subgraph.rootGraph
  return [root, ...root.subgraphs.values()].filter((graph) =>
    graph.nodes.some(
      (node) => node.isSubgraphNode() && node.subgraph === subgraph
    )
  )
}

function namesOf(graph: LGraph, type: string): LGraphNode[] {
  return graph.nodes.filter((node) => node.type === type && setGetName(node))
}

function orphanGetters(graph: LGraph, family: SetGetFamily): LGraphNode[] {
  const set = new Set(namesOf(graph, family.set).map(setGetName))
  return namesOf(graph, family.get).filter(
    (getter) => !set.has(setGetName(getter))
  )
}

function pairsIn(graph: LGraph, family: SetGetFamily): SetGetPair[] {
  const setters = namesOf(graph, family.set)
  const getters = namesOf(graph, family.get)
  return setters.flatMap((setter): SetGetPair[] => {
    const name = setGetName(setter)
    const source =
      uniqueSetter(setters, name) && sourceOf(graph, family, setters, setter)
    if (!source) return []
    const own = getters.filter((getter) => setGetName(getter) === name)
    const pair = {
      name,
      source,
      removed: [setter, ...own],
      getters: own.flatMap((getter) => consumers(graph, getter)),
      passthrough: consumers(graph, setter)
    }
    return [...pair.getters, ...pair.passthrough].every((target) =>
      canFeed(source, target)
    )
      ? [pair]
      : []
  })
}

function canFeed(source: SlotRef, target: SlotRef): boolean {
  return source.node.canConnectTo(
    target.node,
    target.node.inputs[target.slot],
    source.node.outputs[source.slot]
  )
}

function typesConnect(source: SlotRef, target: SlotRef): boolean {
  return LiteGraph.isValidConnection(
    source.node.outputs[source.slot]?.type,
    target.node.inputs[target.slot]?.type
  )
}

function connectPlain(source: SlotRef, target: SlotRef): void {
  source.node.connectSlots(
    source.node.outputs[source.slot],
    target.node,
    target.node.inputs[target.slot],
    undefined
  )
}

function isFedBy(graph: LGraph, source: SlotRef, target: SlotRef): boolean {
  const link = inputLink(graph, target.node.id, target.slot)
  return link?.origin_id === source.node.id && link.origin_slot === source.slot
}

const claimedNames = new WeakMap<SetGetPair, string>()

function claimPairName(graph: LGraph, pair: SetGetPair): string {
  const name = claimedNames.get(pair) ?? addName(graph, pair.source, pair.name)
  claimedNames.set(pair, name)
  return name
}

function relinkPair(graph: LGraph, pair: SetGetPair): boolean {
  const name = claimPairName(graph, pair)
  for (const target of pair.getters) {
    if (canHoldOutputName(target.node))
      connectGetter(graph, pair.source, target, name)
    else connectPlain(pair.source, target)
  }
  for (const target of pair.passthrough) connectPlain(pair.source, target)
  return [...pair.getters, ...pair.passthrough].every((target) =>
    isFedBy(graph, pair.source, target)
  )
}

function planPromotions(
  graphs: LGraph[],
  subgraphs: Subgraph[],
  pairs: Map<LGraph, SetGetPair[]>,
  family: SetGetFamily
): { promotions: Promotion[]; blocked: Set<string> } {
  const promotions: Promotion[] = []
  const blocked = new Set<string>()
  for (const subgraph of subgraphs) {
    const byName = groupBy(orphanGetters(subgraph, family), setGetName)
    for (const [name, getters] of Object.entries(byName)) {
      const instances = graphs.flatMap((graph) =>
        graph.nodes.flatMap((node) => {
          if (!node.isSubgraphNode() || node.subgraph !== subgraph) return []
          const pair = pairs.get(graph)?.find((p) => p.name === name)
          return [{ graph, node, pair }]
        })
      )
      const fed = instances.flatMap(({ graph, node, pair }) =>
        pair ? [{ graph, node, pair }] : []
      )
      const inner = getters.flatMap((getter) =>
        consumers(subgraph, getter).map((target) => ({ getter, target }))
      )
      const type =
        fed[0]?.pair.source.node.outputs[fed[0].pair.source.slot]?.type
      const promotable =
        fed.length > 0 &&
        fed.length === instances.length &&
        fed.every(
          ({ pair }) =>
            pair.source.node.outputs[pair.source.slot]?.type === type
        ) &&
        inner.every(({ target }) => typesConnect(fed[0].pair.source, target))
      if (promotable)
        promotions.push({
          subgraph,
          name,
          type: String(type),
          inner,
          instances: fed
        })
      else blocked.add(name)
    }
  }
  return { promotions, blocked }
}

function instanceSlot(node: SubgraphNode, input: SubgraphInput): SlotRef {
  return {
    node,
    slot: node.inputs.findIndex((slot) => slot._subgraphSlot === input)
  }
}

function promote(promotion: Promotion): boolean {
  const { subgraph, name, type, inner, instances } = promotion
  const input = subgraph.addInput(name, type)
  for (const { target } of inner)
    input.connect(target.node.inputs[target.slot], target.node)
  for (const { graph, node, pair } of instances)
    connectGetter(
      graph,
      pair.source,
      instanceSlot(node, input),
      claimPairName(graph, pair)
    )
  const connected =
    inner.every(
      ({ target }) =>
        inputLink(subgraph, target.node.id, target.slot)?.origin_id ===
        subgraph.inputNode.id
    ) &&
    instances.every(({ graph, node, pair }) =>
      isFedBy(graph, pair.source, instanceSlot(node, input))
    )
  if (!connected) {
    for (const { getter, target } of inner)
      connectPlain({ node: getter, slot: 0 }, target)
    subgraph.removeInput(input)
    return false
  }
  for (const getter of new Set(inner.map(({ getter }) => getter)))
    subgraph.remove(getter)
  return true
}

function planFamily(
  graphs: LGraph[],
  subgraphs: Subgraph[],
  family: SetGetFamily,
  inScope: (name: string) => boolean
): Conversion {
  const planned = new Map(
    graphs.map((graph) => [
      graph,
      pairsIn(graph, family).filter(({ name }) => inScope(name))
    ])
  )
  const { promotions, blocked } = planPromotions(
    graphs,
    subgraphs,
    planned,
    family
  )
  return {
    promotions: promotions.filter(
      ({ name }) => inScope(name) && !blocked.has(name)
    ),
    work: graphs.map((graph) => ({
      graph,
      pairs: (planned.get(graph) ?? []).filter(
        (pair) => !blocked.has(pair.name)
      )
    }))
  }
}

function planConversion(
  root: LGraph,
  scope?: readonly LGraphNode[]
): Conversion[] {
  const subgraphs = [...root.subgraphs.values()]
  const graphs = [root, ...subgraphs]
  return SET_GET_FAMILIES.map((family) =>
    planFamily(
      graphs,
      subgraphs,
      family,
      scopedNames(family, scope) ?? (() => true)
    )
  )
}

function hasWork(plans: Conversion[]): boolean {
  return plans.some(({ work }) => work.some(({ pairs }) => pairs.length))
}

function applyConversion({ promotions, work }: Conversion): number {
  const refused = new Set(
    promotions
      .filter((promotion) => !promote(promotion))
      .map(({ name }) => name)
  )
  let converted = 0
  for (const { graph, pairs } of work) {
    const relinked = pairs.filter(
      (pair) => !refused.has(pair.name) && relinkPair(graph, pair)
    )
    for (const pair of relinked)
      for (const node of pair.removed) graph.remove(node)
    converted += relinked.length
  }
  return converted
}

/** How many Set/Get nodes {@link convertSetGetNodesToNamedLinks} would remove, limited to the scope nodes' names when given. */
export function countConvertibleSetGetNodes(
  root: LGraph,
  scope?: readonly LGraphNode[]
): number {
  const nodes = planConversion(root, scope).flatMap(({ promotions, work }) => [
    ...work.flatMap(({ pairs }) => pairs.flatMap(({ removed }) => removed)),
    ...promotions.flatMap(({ inner }) => inner.map(({ getter }) => getter))
  ])
  return new Set(nodes).size
}

/**
 * Replaces each KJNodes or Easy-Use Set/Get node pair with its source output named after it and hidden links from that output, in every graph, as one undo step.
 * A Get node inside a subgraph whose Set node is in the graph of every instance of that subgraph reads it through a new subgraph input fed by a hidden named link.
 * Set nodes without an input, names set twice in one graph, other Get nodes with no Set node in their own graph and every Set node of their name, and pairs with a refused replacement link stay.
 * Given scope nodes, only the names those Set/Get nodes carry convert, in every graph.
 */
export function convertSetGetNodesToNamedLinks(
  host: LinkMutationHost,
  root: LGraph,
  scope?: readonly LGraphNode[]
): boolean {
  const plans = planConversion(root, scope)
  if (!hasWork(plans)) return false
  let converted = 0
  mutateLink(host, () => {
    for (const plan of plans) converted += applyConversion(plan)
  })
  return converted > 0
}
