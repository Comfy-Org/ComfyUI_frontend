import type {
  LGraph,
  LGraphNode,
  LLink,
} from '@comfyorg/graph-model/entityRegistry'
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { LinkPresentation } from '@comfyorg/graph-model/linkPresentation'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'

import { mutateLink } from '@/lib/litegraph/src/canvas/linkVisibility'
import type { LinkMutationHost } from '@/lib/litegraph/src/canvas/linkVisibility'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { Subgraph, SubgraphNode } from '@/lib/litegraph/src/litegraph'
import { inputLink, outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import type { SubgraphInput } from '@/lib/litegraph/src/subgraph/SubgraphInput'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'

import { addName, canHoldOutputName } from './namedOutputs'
import type { SlotRef } from './namedOutputs'

const SET_GET_FAMILIES = [
  { set: 'SetNode', get: 'GetNode' },
  { set: 'easy setNode', get: 'easy getNode' },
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
  pairs: NamedPair[]
}

interface Promotion {
  subgraph: Subgraph
  name: string
  type: string
  getters: LGraphNode[]
  targets: Target[]
  instances: { graph: LGraph; node: SubgraphNode; pair: SetGetPair }[]
}

interface SetGetPair {
  name: string
  source: SlotRef
  removed: LGraphNode[]
  getters: Target[]
  passthrough: Target[]
}

interface Target {
  node: LGraphNode
  input: INodeInputSlot
}

interface OriginalLink {
  graph: LGraph
  target: Target
  link: LLink
  presentation: Readonly<LinkPresentation> | undefined
}

function setGetName(node: LGraphNode): string {
  const value =
    node.widgets?.[0]?.value ?? node.last_serialization?.widgets_values?.[0]
  return typeof value === 'string' ? value : ''
}

function consumers(graph: LGraph, node: LGraphNode): Target[] {
  return outputLinks(graph, node.id, 0).flatMap((link) => {
    const target = graph.getNodeById(link.target_id)
    const input = target?.inputs[link.target_slot]
    return target && input ? [{ node: target, input }] : []
  })
}

function canReplace(graph: LGraph, node: LGraphNode): boolean {
  return (
    !node.ignore_remove &&
    node.mode === LGraphEventMode.ALWAYS &&
    outputLinks(graph, node.id, 0).every((link) => {
      const target = graph.getNodeById(link.target_id)
      return (
        link.parentId === undefined &&
        target?.type !== 'Reroute' &&
        !!target?.inputs[link.target_slot]
      )
    })
  )
}

function uniqueSetter(
  setters: LGraphNode[],
  name: string,
): LGraphNode | undefined {
  const matching = setters.filter((setter) => setGetName(setter) === name)
  return matching.length === 1 ? matching[0] : undefined
}

function upstreamSetter(
  origin: LGraphNode,
  family: SetGetFamily,
  setters: LGraphNode[],
) {
  if (origin.type === family.set) return origin
  if (origin.type === family.get)
    return uniqueSetter(setters, setGetName(origin))
}

function chainInput(
  graph: LGraph,
  family: SetGetFamily,
  setters: LGraphNode[],
  setter: LGraphNode,
  visited = new Set<LGraphNode>(),
): { origin: LGraphNode; slot: number } | undefined {
  const link = inputLink(graph, setter.id, 0)
  const origin = link && graph.getNodeById(link.origin_id)
  if (!link || !origin || visited.has(setter)) return undefined
  visited.add(setter)
  const upstream = upstreamSetter(origin, family, setters)
  if (upstream)
    return origin.mode === LGraphEventMode.ALWAYS
      ? chainInput(graph, family, setters, upstream, visited)
      : undefined
  return isSetGetNode(origin) ? undefined : { origin, slot: link.origin_slot }
}

function sourceOf(
  graph: LGraph,
  family: SetGetFamily,
  setters: LGraphNode[],
  setter: LGraphNode,
): SlotRef | undefined {
  const input = chainInput(graph, family, setters, setter)
  return input && canHoldOutputName(input.origin)
    ? { node: input.origin, slot: input.slot }
    : undefined
}

function familyOf(node: LGraphNode): SetGetFamily | undefined {
  return SET_GET_FAMILIES.find(
    ({ set, get }) => node.type === set || node.type === get,
  )
}

function isSetGetNode(node: LGraphNode): boolean {
  return familyOf(node) !== undefined
}

function scopedNames(
  family: SetGetFamily,
  scope: readonly LGraphNode[] | undefined,
): ((name: string) => boolean) | undefined {
  if (!scope) return undefined
  const names = new Set(
    scope.filter((node) => familyOf(node) === family).map(setGetName),
  )
  return (name) => names.has(name)
}

/** The KJNodes and Easy-Use Set/Get nodes in the workflow, limited to the names of the scope nodes when given. */
export function setGetNodesIn(
  root: LGraph,
  scope?: readonly LGraphNode[],
): LGraphNode[] {
  return [root, ...root.subgraphs.values()].flatMap((graph) =>
    graph.nodes.filter((node) => {
      const family = familyOf(node)
      if (!family) return false
      return scopedNames(family, scope)?.(setGetName(node)) ?? true
    }),
  )
}

/** Why a Set/Get node that conversion left in place stayed. */
export function setGetSkipReason(node: LGraphNode): SetGetSkipReason {
  const family = familyOf(node)
  const name = setGetName(node)
  const graph = node.graph
  if (!family || !graph || !name) return 'unnamed'
  if (ambiguousForDescendants(graph, family, name)) return 'duplicate'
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
    chainInput(scope, family, namesOf(scope, family.set), setter),
  )
    ? 'refused'
    : 'unfed'
}

function ambiguousForDescendants(
  graph: LGraph,
  family: SetGetFamily,
  name: string,
): boolean {
  if (family.get !== 'GetNode') return false
  const subgraphs = [...graph.rootGraph.subgraphs.values()]
  const graphs = [graph.rootGraph, ...subgraphs]
  return subgraphs.some(
    (subgraph) =>
      orphanGetters(subgraph, family).some(
        (getter) => setGetName(getter) === name,
      ) &&
      ancestorGraphs(subgraph, graphs).has(graph) &&
      scopedSetterGraphs(subgraph, graphs, name).length > 1,
  )
}

function instanceGraphs(subgraph: LGraph): LGraph[] {
  const root = subgraph.rootGraph
  return [root, ...root.subgraphs.values()].filter((graph) =>
    graph.nodes.some(
      (node) => node.isSubgraphNode() && node.subgraph === subgraph,
    ),
  )
}

function namesOf(graph: LGraph, type: string): LGraphNode[] {
  return graph.nodes.filter((node) => node.type === type && setGetName(node))
}

function orphanGetters(graph: LGraph, family: SetGetFamily): LGraphNode[] {
  const set = new Set(namesOf(graph, family.set).map(setGetName))
  return namesOf(graph, family.get).filter(
    (getter) => !set.has(setGetName(getter)),
  )
}

function pairsIn(graph: LGraph, family: SetGetFamily): SetGetPair[] {
  const setters = namesOf(graph, family.set)
  const getters = namesOf(graph, family.get)
  return setters.flatMap((setter): SetGetPair[] => {
    const name = setGetName(setter)
    if (!name.trim()) return []
    const source =
      uniqueSetter(setters, name) && sourceOf(graph, family, setters, setter)
    if (!source) return []
    const own = getters.filter((getter) => setGetName(getter) === name)
    if (![setter, ...own].every((node) => canReplace(graph, node))) return []
    const pair = {
      name,
      source,
      removed: [setter, ...own],
      getters: own.flatMap((getter) => consumers(graph, getter)),
      passthrough: consumers(graph, setter),
    }
    return [...pair.getters, ...pair.passthrough].every((target) =>
      canFeed(source, target),
    )
      ? [pair]
      : []
  })
}

function canFeed(source: SlotRef, target: Target): boolean {
  return source.node.canConnectTo(
    target.node,
    target.input,
    source.node.outputs[source.slot],
  )
}

function typesConnect(source: SlotRef, target: Target): boolean {
  return LiteGraph.isValidConnection(
    source.node.outputs[source.slot]?.type,
    target.input.type,
  )
}

function connect(source: SlotRef, target: Target): LLink | null | undefined {
  if (!target.node.inputs.includes(target.input)) return
  return source.node.connectSlots(
    source.node.outputs[source.slot],
    target.node,
    target.input,
    undefined,
  )
}

function linkAt(graph: LGraph, { node, input }: Target): LLink | undefined {
  return inputLink(graph, node.id, node.inputs.indexOf(input))
}

function promotionInstances(
  graphs: LGraph[],
  subgraph: LGraph,
  pairs: Map<LGraph, SetGetPair[]>,
  name: string,
) {
  return graphs.flatMap((graph) =>
    graph.nodes.flatMap((node) => {
      if (!node.isSubgraphNode() || node.subgraph !== subgraph) return []
      const pair = pairs.get(graph)?.find((p) => p.name === name)
      return [{ graph, node, pair }]
    }),
  )
}

function ancestorGraphs(
  subgraph: LGraph,
  graphs: LGraph[],
  visited = new Set<LGraph>([subgraph]),
) {
  if (subgraph.isRootGraph) return visited
  const parents = graphs.filter((graph) =>
    graph.nodes.some(
      (node) => node.isSubgraphNode() && node.subgraph === subgraph,
    ),
  )
  if (!parents.length) parents.push(subgraph.rootGraph)
  for (const parent of parents) {
    if (visited.has(parent)) continue
    visited.add(parent)
    ancestorGraphs(parent, graphs, visited)
  }
  return visited
}

function scopedSetterGraphs(
  subgraph: Subgraph,
  graphs: LGraph[],
  name: string,
) {
  return [...ancestorGraphs(subgraph, graphs)].flatMap((graph) =>
    graph.nodes
      .filter((node) => node.type === 'SetNode' && setGetName(node) === name)
      .map(() => graph),
  )
}

function planPromotion(
  subgraph: Subgraph,
  name: string,
  getters: LGraphNode[],
  candidates: ReturnType<typeof promotionInstances>,
): Promotion | undefined {
  const instances = candidates.flatMap(({ graph, node, pair }) =>
    pair ? [{ graph, node, pair }] : [],
  )
  const pair = instances.at(0)?.pair
  if (
    !pair ||
    instances.length !== candidates.length ||
    instances.some((instance) => instance.pair !== pair) ||
    !getters.every((getter) => canReplace(subgraph, getter))
  )
    return
  const targets = getters.flatMap((getter) => consumers(subgraph, getter))
  if (!targets.every((target) => typesConnect(pair.source, target))) return
  return {
    subgraph,
    name,
    type: String(pair.source.node.outputs[pair.source.slot]?.type),
    getters,
    targets,
    instances,
  }
}

function blockSetterPairs(
  scopes: LGraph[],
  name: string,
  pairs: Map<LGraph, SetGetPair[]>,
  blocked: Set<SetGetPair>,
) {
  for (const graph of scopes) {
    const pair = pairs.get(graph)?.find((pair) => pair.name === name)
    if (pair) blocked.add(pair)
  }
}

function planPromotions(
  graphs: LGraph[],
  subgraphs: Subgraph[],
  pairs: Map<LGraph, SetGetPair[]>,
  family: SetGetFamily,
): { promotions: Promotion[]; blocked: Set<SetGetPair> } {
  const promotions: Promotion[] = []
  const blocked = new Set<SetGetPair>()
  if (family.get !== 'GetNode') return { promotions, blocked }
  for (const subgraph of subgraphs) {
    const orphans = orphanGetters(subgraph, family)
    for (const name of new Set(orphans.map(setGetName))) {
      const scopes = scopedSetterGraphs(subgraph, graphs, name)
      const promotion =
        scopes.length === 1
          ? planPromotion(
              subgraph,
              name,
              orphans.filter((getter) => setGetName(getter) === name),
              promotionInstances(graphs, subgraph, pairs, name),
            )
          : undefined
      if (promotion) promotions.push(promotion)
      else blockSetterPairs(scopes, name, pairs, blocked)
    }
  }
  return { promotions, blocked }
}

function planFamily(
  graphs: LGraph[],
  subgraphs: Subgraph[],
  family: SetGetFamily,
  inScope: (name: string) => boolean,
): Conversion {
  const planned = new Map(
    graphs.map((graph) => [
      graph,
      pairsIn(graph, family).filter(({ name }) => inScope(name)),
    ]),
  )
  const { promotions, blocked } = planPromotions(
    graphs,
    subgraphs,
    planned,
    family,
  )
  return {
    promotions: promotions.filter(({ instances }) =>
      instances.every(({ pair }) => !blocked.has(pair)),
    ),
    pairs: graphs.flatMap((graph) =>
      (planned.get(graph) ?? []).flatMap((pair) =>
        blocked.has(pair) ? [] : [{ graph, pair }],
      ),
    ),
  }
}

function planConversion(
  root: LGraph,
  scope?: readonly LGraphNode[],
): Conversion[] {
  const subgraphs = [...root.subgraphs.values()]
  const graphs = [root, ...subgraphs]
  return SET_GET_FAMILIES.map((family) =>
    planFamily(
      graphs,
      subgraphs,
      family,
      scopedNames(family, scope) ?? (() => true),
    ),
  )
}

function hasWork(plans: Conversion[]): boolean {
  return plans.some(({ pairs }) => pairs.length)
}

function rememberLink(graph: LGraph, target: Target): OriginalLink[] {
  const link = linkAt(graph, target)
  if (!link) return []
  const presentation = useLinkPresentationStore().getPresentation(
    graphScopeOf(graph),
    link.id,
  )
  return [{ graph, target, link, presentation }]
}

function restoreLink({ graph, target, link, presentation }: OriginalLink) {
  const current = linkAt(graph, target)
  if (current === link) return
  if (current) graph._removeLink(current.id)
  const slot = target.node.inputs.indexOf(target.input)
  if (slot === -1) return
  link.target_slot = slot
  graph._addLink(link)
  if (presentation)
    useLinkPresentationStore().patch(graphScopeOf(graph), link.id, presentation)
}

function connectPromotion(
  { subgraph, name, type, targets, instances }: Promotion,
  ports: Port[],
  replacements: Replacement[],
  named: NamedReplacement[],
): boolean {
  const input = subgraph.addInput(name, type)
  const port: Port = { subgraph, input, pair: instances[0].pair, getters: [] }
  ports.push(port)
  for (const target of targets) {
    if (!target.node.inputs.includes(target.input)) return false
    const link = input.connect(target.input, target.node)
    if (!link) return false
    replacements.push({ graph: subgraph, target, link })
    if (canHoldOutputName(target.node)) port.getters.push(link)
  }
  for (const { graph, node, pair } of instances) {
    const slot = node.inputs.find((slot) => slot._subgraphSlot === input)
    if (!slot) return false
    const target = { node, input: slot }
    const link = connect(pair.source, target)
    if (!link) return false
    replacements.push({ graph, target, link })
    named.push({ graph, pair, link })
  }
  return true
}

interface Port {
  subgraph: Subgraph
  input: SubgraphInput
  pair: SetGetPair
  getters: LLink[]
}

type Replacement = Pick<OriginalLink, 'graph' | 'target' | 'link'>
type NamedReplacement = Pick<Replacement, 'graph' | 'link'> & {
  pair: SetGetPair
}

function connectPair(
  { graph, pair }: NamedPair,
  replacements: Replacement[],
  named: NamedReplacement[],
) {
  for (const target of [...pair.getters, ...pair.passthrough]) {
    const link = connect(pair.source, target)
    if (!link) return false
    replacements.push({ graph, target, link })
    if (pair.getters.includes(target) && canHoldOutputName(target.node))
      named.push({ graph, pair, link })
  }
  return true
}

type NamedPair = { graph: LGraph; pair: SetGetPair }

function nameInput(
  subgraph: Subgraph,
  input: SubgraphInput,
  claimed: string,
  getters: LLink[],
) {
  if (input.name !== claimed) subgraph.renameInput(input, claimed)
  const slot = subgraph.inputs.indexOf(input)
  const label = addName(subgraph, { node: subgraph.inputNode, slot }, claimed)
  for (const link of getters)
    useLinkPresentationStore().patch(graphScopeOf(subgraph), link.id, {
      hidden: true,
      label,
    })
}

function finishConversion(
  pairs: NamedPair[],
  named: NamedReplacement[],
  ports: Port[],
  promotions: Promotion[],
) {
  const presentations = useLinkPresentationStore()
  const labels = new Map<SetGetPair, string>()
  for (const { graph, pair } of pairs)
    labels.set(pair, addName(graph, pair.source, pair.name.trim()))
  for (const { graph, pair, link } of named)
    presentations.patch(graphScopeOf(graph), link.id, {
      hidden: true,
      label: labels.get(pair),
    })
  for (const { subgraph, input, pair, getters } of ports)
    nameInput(subgraph, input, labels.get(pair) ?? input.name, getters)
  for (const { graph, pair } of pairs)
    for (const node of pair.removed) graph.remove(node)
  for (const { subgraph, getters } of promotions)
    for (const getter of getters) subgraph.remove(getter)
}

function conversionGroups(plans: Conversion[]): Set<Conversion> {
  const pairs = plans.flatMap((plan) => plan.pairs)
  const owners = new Map(
    pairs.flatMap(({ pair }) =>
      pair.removed.map((node) => [node, pair] as const),
    ),
  )
  const groups = new Map<SetGetPair, Conversion>(
    pairs.map((entry) => [entry.pair, { pairs: [entry], promotions: [] }]),
  )
  const merge = (pair: SetGetPair, targets: Target[]) => {
    const group = groups.get(pair)
    if (!group) return
    for (const { node } of targets) {
      const owner = owners.get(node)
      const other = owner && groups.get(owner)
      if (!other || other === group) continue
      group.pairs.push(...other.pairs)
      group.promotions.push(...other.promotions)
      for (const { pair } of other.pairs) groups.set(pair, group)
    }
  }
  for (const { pair } of pairs)
    merge(pair, [...pair.getters, ...pair.passthrough])
  for (const promotion of plans.flatMap((plan) => plan.promotions)) {
    const { pair } = promotion.instances[0]
    merge(pair, promotion.targets)
    groups.get(pair)?.promotions.push(promotion)
  }
  return new Set(groups.values())
}

function applyConversion({ pairs, promotions }: Conversion): boolean {
  const originals = [
    ...pairs.flatMap(({ graph, pair }) =>
      [...pair.getters, ...pair.passthrough].flatMap((target) =>
        rememberLink(graph, target),
      ),
    ),
    ...promotions.flatMap(({ subgraph, targets }) =>
      targets.flatMap((target) => rememberLink(subgraph, target)),
    ),
  ]
  const ports: Port[] = []
  const replacements: Replacement[] = []
  const named: NamedReplacement[] = []
  let connected = false
  try {
    for (const promotion of promotions)
      if (!connectPromotion(promotion, ports, replacements, named)) return false
    for (const pair of pairs)
      if (!connectPair(pair, replacements, named)) return false
    connected = replacements.every(
      ({ graph, target, link }) => linkAt(graph, target) === link,
    )
    if (!connected) return false
  } finally {
    if (!connected) {
      for (const { subgraph, input } of ports.reverse())
        subgraph.removeInput(input)
      for (const original of originals) restoreLink(original)
    }
  }

  finishConversion(pairs, named, ports, promotions)
  return true
}

/** How many Set/Get nodes {@link convertSetGetNodesToNamedLinks} would remove, limited to the scope nodes' names when given. */
export function countConvertibleSetGetNodes(
  root: LGraph,
  scope?: readonly LGraphNode[],
): number {
  const nodes = planConversion(root, scope).flatMap(({ promotions, pairs }) => [
    ...pairs.flatMap(({ pair }) => pair.removed),
    ...promotions.flatMap(({ getters }) => getters),
  ])
  return new Set(nodes).size
}

export function convertSetGetNodesToNamedLinks(
  host: LinkMutationHost,
  root: LGraph,
  scope?: readonly LGraphNode[],
): boolean {
  const plans = planConversion(root, scope)
  if (!hasWork(plans)) return false
  const groups = conversionGroups(plans)
  let converted = false
  mutateLink(host, () => {
    for (const group of groups) if (applyConversion(group)) converted = true
  })
  return converted
}
