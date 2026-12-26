import type {
  LGraph,
  LGraphNode,
  LLink,
} from '@comfyorg/graph-model/entityRegistry'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import type { LinkPresentation } from '@comfyorg/graph-model/linkPresentation'
import { uniqueName } from '@comfyorg/graph-model/widgetId'
import { uniqBy } from 'es-toolkit'

import { transferLinkPresentation } from '@/core/graph/transferLinkPresentation'
import { startLinkHideTransitions } from '@/lib/litegraph/src/canvas/linkHideTransition'
import { mutateLink } from '@/lib/litegraph/src/canvas/linkVisibility'
import type { LinkMutationHost } from '@/lib/litegraph/src/canvas/linkVisibility'
import { outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import {
  isSubgraphInputNode,
  isSubgraphOutputNode,
  sourceNodeById,
  sourceSlots,
  targetNodeById,
} from '@/lib/litegraph/src/subgraph/linkEndNodes'
import type {
  SourceNode,
  TargetNode,
} from '@/lib/litegraph/src/subgraph/linkEndNodes'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import {
  outputKeys,
  subgraphInputKeys,
  subgraphInputOwner,
  useOutputNameStore,
  useSubgraphInputNameStore,
} from '@/stores/outputNameStore'
import type { OutputName } from '@/stores/outputNameStore'
import { isSubgraph } from '@/utils/typeGuardUtil'

/** A slot of a node, by index. */
export interface SlotRef {
  node: LGraphNode
  slot: number
}

/** An output that holds names: a node output, or a subgraph input as its subgraph reads it. */
export interface SourceRef {
  node: SourceNode
  slot: number
}

/** An input a getter can arrive at: a node input, or a subgraph output as its subgraph feeds it. */
export interface TargetRef {
  node: TargetNode
  slot: number
}

/** One of the names a node output or subgraph input holds, by its label. */
export interface NamedSource extends SourceRef {
  label: string
}

function tracked(source: SourceRef): () => SourceRef {
  const { node } = source
  const slot = sourceSlots(node)[source.slot]
  return () => ({
    node,
    slot: sourceSlots(node).findIndex((candidate) => candidate === slot),
  })
}

function sourceKeys(graph: Pick<LGraph, 'rootGraph'>, node: SourceNode) {
  return isSubgraphInputNode(node)
    ? subgraphInputKeys(node.subgraph)
    : outputKeys(graph, node)
}

function nameStore(node: SourceNode) {
  return isSubgraphInputNode(node)
    ? useSubgraphInputNameStore()
    : useOutputNameStore()
}

function sources(graph: LGraph): SourceNode[] {
  return isSubgraph(graph) ? [graph.inputNode, ...graph.nodes] : graph.nodes
}

function storedNames(
  graph: Pick<LGraph, 'rootGraph'>,
  { node, slot }: SourceRef,
): readonly OutputName[] {
  return nameStore(node).get(sourceKeys(graph, node)[slot]) ?? []
}

/** The labels of an output's names, which its getters, the hidden links labeled with them, show. */
export function getOutputLabels(
  graph: Pick<LGraph, 'rootGraph'>,
  output: SourceRef,
): string[] {
  return storedNames(graph, output).map(({ label }) => label)
}

/** Whether a node takes part in named links; Reroute and PrimitiveNode change their output type in place, so they never do. */
export function canHoldOutputName(node: Pick<LGraphNode, 'type'>): boolean {
  return node.type !== 'Reroute' && node.type !== 'PrimitiveNode'
}

/** Whether a link source can hold names: a subgraph input, or a node that takes part in named links. */
export function canHoldName(node: SourceNode): boolean {
  return isSubgraphInputNode(node) || canHoldOutputName(node)
}

/** Whether a link target can take a getter: a subgraph output, or a node that takes part in named links. */
export function canTakeGetter(node: TargetNode): boolean {
  return isSubgraphOutputNode(node) || canHoldOutputName(node)
}

function isSameSlot(a: SourceRef, b: SourceRef): boolean {
  return a.node === b.node && a.slot === b.slot
}

function otherNames(graph: LGraph, output: SourceRef) {
  return sources(graph).flatMap((node) =>
    sourceSlots(node).flatMap((_, slot) =>
      isSameSlot({ node, slot }, output)
        ? []
        : storedNames(graph, { node, slot }).map((stored) => ({
            node,
            slot,
            ...stored,
          })),
    ),
  )
}

function slotType({ node, slot }: SourceRef): string {
  return String(sourceSlots(node)[slot]?.type)
}

function sameTypeNames(graph: LGraph, output: SourceRef) {
  return otherNames(graph, output).filter(
    (named) => slotType(named) === slotType(output),
  )
}

function writeNames(
  graph: Pick<LGraph, 'rootGraph'>,
  output: SourceRef,
  names: OutputName[],
): void {
  if (names.length) graph.rootGraph.extra.outputNamesVersion = 1
  nameStore(output.node).set(
    sourceKeys(graph, output.node)[output.slot],
    names.length ? names : undefined,
  )
}

/** Gives an output a name, taking the next free `#n` when another output in its graph holds it, and returns the name it got; one call is not an undo step. */
export function addName(
  graph: LGraph,
  output: SourceRef,
  label: string,
): string {
  const own = storedNames(graph, output)
  if (!canHoldName(output.node) || own.some((stored) => stored.label === label))
    return label
  const taken = new Set(
    [...otherNames(graph, output), ...own].map(({ label }) => label),
  )
  const base = label.replace(/#\d+$/, '')
  const unique = taken.has(label)
    ? uniqueName(
        base,
        (candidate) => candidate === base || taken.has(candidate),
      )
    : label
  writeNames(graph, output, [...own, { name: unique, label: unique }])
  return unique
}

function relabelGetters(
  graph: LGraph,
  output: SourceRef,
  from: string,
  to: string,
): void {
  if (from === to) return
  const scope = graphScopeOf(graph)
  const store = useLinkPresentationStore()
  for (const link of getters(graph, { ...output, label: from }))
    store.patch(scope, link.id, { label: to })
}

function claimName(graph: LGraph, output: SourceRef, label: string): string {
  const unique = addName(graph, output, label)
  relabelGetters(graph, output, label, unique)
  return unique
}

const claimedLabels = new WeakMap<LGraphNode, Map<string, string>>()

/** The name a getter labeled `label` shows once `claimOutputNames` renamed its output's names, as a pasted getter of a pasted setter. */
export function claimedLabel(
  node: LGraphNode,
  slot: number,
  label: string,
): string {
  return claimedLabels.get(node)?.get(`${slot}:${label}`) ?? label
}

function removeName(
  graph: Pick<LGraph, 'rootGraph'>,
  output: SourceRef,
  label: string,
): void {
  writeNames(
    graph,
    output,
    storedNames(graph, output).filter((stored) => stored.label !== label),
  )
}

/** The names each output of a node holds, by slot. */
export function readOutputNames(
  graph: Pick<LGraph, 'rootGraph'>,
  node: Pick<LGraphNode, 'id' | 'outputs'>,
): (readonly OutputName[] | undefined)[] {
  const store = useOutputNameStore()
  return outputKeys(graph, node).map((key) => store.get(key))
}

/** Moves a node's output names as its outputs moved, like their links: output `i` takes `previous[sources[i]]`, read by `readOutputNames` before the move, and names no source points at are dropped. */
export function followOutputMoves(
  graph: Pick<LGraph, 'rootGraph'>,
  node: Pick<LGraphNode, 'id' | 'outputs'>,
  previous: readonly (readonly OutputName[] | undefined)[],
  sources: readonly (number | undefined)[],
): void {
  const store = useOutputNameStore()
  store.clearNode(graph.rootGraph.id, node.id)
  const keys = outputKeys(graph, node)
  for (const [slot, source] of sources.entries()) {
    const names = source === undefined ? undefined : previous[source]
    store.set(keys[slot], names && [...names])
  }
}

/** Renames a node's output names that another output in the graph already holds to the first free `name#n`, relabelling their getters. */
export function claimOutputNames(graph: LGraph, node: LGraphNode): void {
  const renamed = new Map<string, string>()
  for (const slot of node.outputs.keys()) {
    const names = storedNames(graph, { node, slot })
    writeNames(graph, { node, slot }, [])
    for (const { label } of names)
      renamed.set(`${slot}:${label}`, claimName(graph, { node, slot }, label))
  }
  claimedLabels.set(node, renamed)
}

function labelOf(presentation: Readonly<LinkPresentation> | undefined) {
  return presentation?.hidden
    ? presentation.label?.trim() || undefined
    : undefined
}

function getters(graph: LGraph, { node, slot, label }: NamedSource): LLink[] {
  const scope = graphScopeOf(graph)
  const store = useLinkPresentationStore()
  return outputLinks(graph, node.id, slot).filter(
    (link) => labelOf(store.getPresentation(scope, link.id)) === label,
  )
}

/** The name a getter gets: the label of a hidden link, or undefined for any other link. */
export function getterLabel(graph: LGraph, link: LLink): string | undefined {
  return labelOf(
    useLinkPresentationStore().getPresentation(graphScopeOf(graph), link.id),
  )
}

/** Whether a hidden link is a getter of a name its output no longer holds, like a Get node whose Set node is gone. */
export function isUnboundGetter(
  graph: LGraph,
  link: LLink,
  presentation: Readonly<LinkPresentation> | undefined,
): boolean {
  const label = labelOf(presentation)
  const node = sourceNodeById(graph, link.origin_id)
  return (
    !!label &&
    !!node &&
    !getOutputLabels(graph, { node, slot: link.origin_slot }).includes(label)
  )
}

function holdsNames(graph: LGraph, node: SourceNode): boolean {
  return nameStore(node).hasNode(
    graph.rootGraph.id,
    isSubgraphInputNode(node) ? subgraphInputOwner(node.subgraph) : node.id,
  )
}

/** Names that no getter shows, each drawn as its own nametag at the output like a Set node without Getters. */
export function getUnshownOutputNames(graph: LGraph): NamedSource[] {
  return sources(graph).flatMap((node) =>
    holdsNames(graph, node)
      ? sourceSlots(node).flatMap((_, slot) =>
          getOutputLabels(graph, { node, slot })
            .map((label) => ({ node, slot, label }))
            .filter((named) => !getters(graph, named).length),
        )
      : [],
  )
}

/** Same-type names that other outputs hold with getters, which `output` can take over. */
export function getSetterCandidateNames(
  graph: LGraph,
  output: SourceRef,
): NamedSource[] {
  const own = new Set(getOutputLabels(graph, output))
  return sameTypeNames(graph, output)
    .map(({ node, slot, label }) => ({ node, slot, label }))
    .filter((named) => !own.has(named.label) && getters(graph, named).length)
}

/** The names held by outputs that can connect to `input`, which it can take a getter of. */
export function getConnectableNames(
  graph: LGraph,
  input: TargetRef,
): NamedSource[] {
  function namesOf(node: SourceNode): NamedSource[] {
    return sourceSlots(node).flatMap((_, slot) => {
      if (!canConnect({ node, slot }, input)) return []
      return getOutputLabels(graph, { node, slot }).map((label) => ({
        node,
        slot,
        label,
      }))
    })
  }
  return sources(graph).filter(canHoldName).flatMap(namesOf)
}

function moveOutputName(graph: LGraph, from: NamedSource, to: SourceRef): void {
  if (isSameSlot(from, to) || !canHoldName(to.node)) return
  removeName(graph, from, from.label)
  claimName(graph, to, from.label)
}

/** Gives an output the name shown by a getter now leaving it, as when converting a setter into a subgraph moves its getters onto the subgraph node. */
export function inheritOutputName(
  graph: LGraph,
  presentation: Readonly<LinkPresentation> | undefined,
  output: SourceRef,
): void {
  const label = labelOf(presentation)
  if (label) claimName(graph, output, label)
}

/** In a workflow that has never named an output, names each labeled hidden link's output after its label, so links labeled before output names existed load as getters. */
export function adoptLegacyGetters(root: LGraph): void {
  if (root.extra.outputNamesVersion) return
  const presentations = useLinkPresentationStore()
  for (const graph of [root, ...root.subgraphs.values()]) {
    const scope = graphScopeOf(graph)
    for (const link of graph.links.values()) {
      const node = sourceNodeById(graph, link.origin_id)
      if (node)
        inheritOutputName(
          graph,
          presentations.getPresentation(scope, link.id),
          {
            node,
            slot: link.origin_slot,
          },
        )
    }
  }
}

/** Whether a link may move to an output of `node`: a getter only moves to a node that can hold its name. */
export function canMoveLinkTo(
  node: Pick<LGraphNode, 'type'>,
  presentation: Readonly<LinkPresentation> | undefined,
): boolean {
  return !labelOf(presentation) || canHoldOutputName(node)
}

/** After a link moves to another output, moves the name it shows with it once no getter of that name is left behind. */
export function carryOutputName(
  graph: LGraph,
  presentation: Readonly<LinkPresentation> | undefined,
  from: SourceRef,
  to: SourceRef,
): void {
  const label = labelOf(presentation)
  if (!label || !getOutputLabels(graph, from).includes(label)) return
  const named = { ...from, label }
  if (!getters(graph, named).length) moveOutputName(graph, named, to)
}

/** Whether a link may connect an output to an input; a subgraph input never feeds its subgraph's output directly. */
export function canConnect(
  { node, slot }: SourceRef,
  input: TargetRef,
): boolean {
  if (isSubgraphOutputNode(input.node)) {
    const inputSlot = input.node.slots[input.slot]
    return (
      !isSubgraphInputNode(node) &&
      node.canConnectTo(input.node, inputSlot, node.outputs[slot])
    )
  }
  const inputSlot = input.node.inputs[input.slot]
  return isSubgraphInputNode(node)
    ? node.canConnectTo(input.node, inputSlot, node.slots[slot])
    : node.canConnectTo(input.node, inputSlot, node.outputs[slot])
}

function connectFrom(
  { node, slot }: SourceRef,
  input: TargetRef,
): LLink | undefined {
  if (isSubgraphOutputNode(input.node))
    return isSubgraphInputNode(node)
      ? undefined
      : input.node.slots[input.slot].connect(node.outputs[slot], node)
  const inputSlot = input.node.inputs[input.slot]
  return isSubgraphInputNode(node)
    ? node.slots[slot].connect(inputSlot, input.node)
    : (node.connectSlots(
        node.outputs[slot],
        input.node,
        inputSlot,
        undefined,
      ) ?? undefined)
}

/** Connects a hidden link labeled `label` from an output to an input and names the output with it; one call is not an undo step. */
export function connectGetter(
  graph: LGraph,
  output: SourceRef,
  input: TargetRef,
  label: string,
): void {
  if (!canHoldName(output.node) || !canTakeGetter(input.node)) return
  const current = tracked(output)
  const link = connectFrom(output, input)
  if (!link) return
  presentAsGetter(graph, current(), link.id, label)
}

/** Hides the link from `output` as a getter labeled `label` and names the output with it. */
export function presentAsGetter(
  graph: LGraph,
  output: SourceRef,
  linkId: LinkId,
  label: string,
): void {
  useLinkPresentationStore().patch(graphScopeOf(graph), linkId, {
    hidden: true,
    label: (label && claimName(graph, output, label)) || undefined,
  })
}

/** The name a getter from `output` shows when none is picked: its first name, else its slot's label. */
export function defaultOutputLabel(graph: LGraph, output: SourceRef): string {
  const slot = sourceSlots(output.node)[output.slot]
  return (
    getOutputLabels(graph, output)[0] ??
    (slot.label || slot.localized_name || slot.name)
  )
}

/** Connects a getter of the name `label` from an output to an input, naming the output with it if needed, as one undo step. */
export function connectWithHiddenLink(
  host: LinkMutationHost,
  graph: LGraph,
  output: SourceRef,
  input: TargetRef,
  label = defaultOutputLabel(graph, output),
): void {
  mutateLink(host, () => connectGetter(graph, output, input, label))
}

/** What taking over a name did: refused, or moved it and disconnected the getters whose nodes refused the new source, by node title. */
export type NameTakeover =
  | { ok: false }
  | { ok: true; disconnected: readonly string[] }

const tookOver: NameTakeover = { ok: true, disconnected: [] }

function moveGetters(
  graph: LGraph,
  from: NamedSource,
  to: () => SourceRef,
): string[] {
  const scope = graphScopeOf(graph)
  const disconnected = []
  for (const link of getters(graph, from)) {
    const node = targetNodeById(graph, link.target_id)
    const input = node && { node, slot: link.target_slot }
    const presentation = useLinkPresentationStore().getPresentation(
      scope,
      link.id,
    )
    if (!input || !canConnect(to(), input)) {
      graph.removeLink(link.id)
      continue
    }
    const moved = connectFrom(to(), input)
    if (!moved) {
      graph.removeLink(link.id)
      disconnected.push(
        isSubgraphOutputNode(input.node)
          ? input.node.slots[input.slot].displayName
          : input.node.title,
      )
      continue
    }
    transferLinkPresentation(scope, presentation, moved.id)
  }
  return disconnected
}

function canMoveGetters(
  graph: LGraph,
  holder: NamedSource,
  output: SourceRef,
): boolean {
  const targets = []
  for (const link of getters(graph, holder)) {
    const node = targetNodeById(graph, link.target_id)
    if (!node || node === output.node) continue
    const target = { node, slot: link.target_slot }
    if (!canConnect(output, target)) return false
    targets.push(target)
  }
  if (!isSubgraphInputNode(output.node)) return true
  const port = output.node.slots[output.slot]
  const widgets = targets.flatMap(({ node, slot }) =>
    isSubgraphOutputNode(node)
      ? []
      : (node.getWidgetFromSlot(node.inputs[slot]) ?? []),
  )
  const reference = port._widget ?? widgets[0]
  return widgets.every((widget) => port.matchesWidget(widget, reference))
}

function rebind(
  graph: LGraph,
  holder: NamedSource,
  output: SourceRef,
): NameTakeover {
  if (!canHoldName(output.node) || !canMoveGetters(graph, holder, output))
    return { ok: false }
  const previous = tracked(holder)
  const current = tracked(output)
  const disconnected = moveGetters(graph, holder, current)
  moveOutputName(graph, { ...previous(), label: holder.label }, current())
  return { ok: true, disconnected }
}

function adoptUnlabelledLinks(graph: LGraph, output: SourceRef, label: string) {
  const scope = graphScopeOf(graph)
  const store = useLinkPresentationStore()
  for (const link of outputLinks(graph, output.node.id, output.slot)) {
    const presentation = store.getPresentation(scope, link.id)
    if (presentation?.hidden && !labelOf(presentation))
      store.patch(scope, link.id, { label })
  }
}

export function setOutputName(
  host: LinkMutationHost,
  graph: LGraph,
  output: SourceRef,
  value: string,
): NameTakeover {
  const label = value.trim()
  if (!label) return tookOver
  if (!canHoldName(output.node)) return { ok: false }
  const current = tracked(output)
  return mutateLink(host, () => {
    const holder = sameTypeNames(graph, output).find(
      (named) => named.label === label,
    )
    const takeover = holder ? rebind(graph, holder, output) : tookOver
    if (!takeover.ok) return takeover
    adoptUnlabelledLinks(
      graph,
      current(),
      holder?.label ?? claimName(graph, current(), label),
    )
    return takeover
  })
}

/** Removes a name from an output and disconnects its getters, like deleting a Set node, as one undo step. */
export function removeOutputName(
  host: LinkMutationHost,
  graph: LGraph,
  named: NamedSource,
): void {
  mutateLink(host, () => {
    for (const link of getters(graph, named)) graph.removeLink(link.id)
    removeName(graph, named, named.label)
  })
}

/** Moves the name `holder` gives its output, with its getters, onto `output`, as one undo step. */
export function makeSetter(
  host: LinkMutationHost,
  graph: LGraph,
  holder: NamedSource,
  output: SourceRef,
): NameTakeover {
  return mutateLink(host, () => rebind(graph, holder, output))
}

/** Relabels hidden links as one undo step; their outputs gain the new name and lose an old one no getter shows any more. */
export function renameNamedLinks(
  host: LinkMutationHost,
  graph: LGraph,
  linkIds: readonly LinkId[],
  value: string,
): void {
  const label = value.trim() || undefined
  const scope = graphScopeOf(graph)
  const store = useLinkPresentationStore()
  mutateLink(host, () => {
    const renamed = linkIds.flatMap((linkId) => {
      const link = graph.getLink(linkId)
      const node = link && sourceNodeById(graph, link.origin_id)
      const previous = labelOf(store.getPresentation(scope, linkId))
      store.patch(scope, linkId, { label })
      return node ? [{ node, slot: link.origin_slot, previous }] : []
    })
    if (!label) return
    for (const { previous, ...output } of renamed) {
      if (
        previous &&
        previous !== label &&
        getOutputLabels(graph, output).includes(previous) &&
        !getters(graph, { ...output, label: previous }).length
      )
        removeName(graph, output, previous)
    }
    for (const output of uniqBy(
      renamed,
      ({ node, slot }) => `${node.id}:${slot}`,
    ))
      claimName(graph, output, label)
  })
}

/** Hides every link from the nodes' outputs as a getter of its output's name, naming unnamed outputs after their slot, as one undo step. */
export function convertOutputsToNamedLinks(
  host: LinkMutationHost,
  graph: LGraph,
  nodes: readonly LGraphNode[],
): boolean {
  const scope = graphScopeOf(graph)
  const store = useLinkPresentationStore()
  const outputs = nodes.filter(canHoldOutputName).flatMap((node) =>
    node.outputs.flatMap((_, slot) => {
      const links = outputLinks(graph, node.id, slot).filter((link) => {
        const target = targetNodeById(graph, link.target_id)
        return (
          !!target &&
          canTakeGetter(target) &&
          !labelOf(store.getPresentation(scope, link.id))
        )
      })
      return links.length ? [{ node, slot, links }] : []
    }),
  )
  if (!outputs.length) return false
  mutateLink(host, () => {
    const newlyHidden = outputs.flatMap(({ links, ...output }) => {
      const label = claimName(graph, output, defaultOutputLabel(graph, output))
      return links.flatMap((link) => {
        const wasHidden = store.getPresentation(scope, link.id)?.hidden
        store.patch(scope, link.id, { hidden: true, label })
        return wasHidden ? [] : [link.id]
      })
    })
    startLinkHideTransitions(scope.rootGraphId, newlyHidden, performance.now())
  })
  return true
}
