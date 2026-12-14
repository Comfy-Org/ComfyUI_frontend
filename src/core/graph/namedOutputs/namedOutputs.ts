import { uniqBy } from 'es-toolkit'
import type {
  LGraph,
  LGraphNode,
  LLink
} from '@comfyorg/graph-model/entityRegistry'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import type { LinkPresentation } from '@comfyorg/graph-model/linkPresentation'
import { uniqueName } from '@comfyorg/graph-model/widgetId'

import { transferLinkPresentation } from '@/core/graph/transferLinkPresentation'
import { startLinkHideTransitions } from '@/lib/litegraph/src/canvas/linkHideTransition'
import { mutateLink } from '@/lib/litegraph/src/canvas/linkVisibility'
import type { LinkMutationHost } from '@/lib/litegraph/src/canvas/linkVisibility'
import { outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import { outputKeys, useOutputNameStore } from '@/stores/outputNameStore'
import type { OutputName } from '@/stores/outputNameStore'
import { isSubgraph } from '@/utils/typeGuardUtil'

/** A slot of a node, by index. */
export interface SlotRef {
  node: LGraphNode
  slot: number
}

/** One of the names an output holds, by its label. */
export interface NamedSlot extends SlotRef {
  label: string
}

type NameGraph = Pick<LGraph, 'rootGraph' | 'nodes'>

function storedNames(
  graph: Pick<LGraph, 'rootGraph'>,
  { node, slot }: SlotRef
): readonly OutputName[] {
  return useOutputNameStore().get(outputKeys(graph, node)[slot]) ?? []
}

/** The labels of an output's names, which its getters, the hidden links labeled with them, show. */
export function getOutputLabels(
  graph: Pick<LGraph, 'rootGraph'>,
  output: SlotRef
): string[] {
  return storedNames(graph, output).map(({ label }) => label)
}

/** Whether a node takes part in named links; Reroute and PrimitiveNode change their output type in place, so they never do. */
export function canHoldOutputName(node: Pick<LGraphNode, 'type'>): boolean {
  return node.type !== 'Reroute' && node.type !== 'PrimitiveNode'
}

function isSameSlot(a: SlotRef, b: SlotRef): boolean {
  return a.node === b.node && a.slot === b.slot
}

function otherNames(graph: NameGraph, output: SlotRef) {
  return graph.nodes.flatMap((node) =>
    node.outputs.flatMap((_, slot) =>
      isSameSlot({ node, slot }, output)
        ? []
        : storedNames(graph, { node, slot }).map((stored) => ({
            node,
            slot,
            ...stored
          }))
    )
  )
}

function isSameType(a: SlotRef, b: SlotRef): boolean {
  return (
    String(a.node.outputs[a.slot]?.type) ===
    String(b.node.outputs[b.slot]?.type)
  )
}

function sameTypeNames(graph: NameGraph, output: SlotRef) {
  return otherNames(graph, output).filter((named) => isSameType(named, output))
}

function writeNames(
  graph: NameGraph,
  output: SlotRef,
  names: OutputName[]
): void {
  if (names.length) graph.rootGraph.extra.outputNamesVersion = 1
  useOutputNameStore().set(
    outputKeys(graph, output.node)[output.slot],
    names.length ? names : undefined
  )
}

/** Gives an output a name, taking the next free `#n` when another output holds it, and returns the name it got; one call is not an undo step. */
export function addName(
  graph: NameGraph,
  output: SlotRef,
  label: string
): string {
  const own = storedNames(graph, output)
  if (
    !canHoldOutputName(output.node) ||
    own.some((stored) => stored.label === label)
  )
    return label
  const taken = new Set(
    [...otherNames(graph, output), ...own].map(({ label }) => label)
  )
  const base = label.replace(/#\d+$/, '')
  const unique = taken.has(label)
    ? uniqueName(
        base,
        (candidate) => candidate === base || taken.has(candidate)
      )
    : label
  writeNames(graph, output, [...own, { name: unique, label: unique }])
  return unique
}

function relabelGetters(
  graph: LGraph,
  output: SlotRef,
  from: string,
  to: string
): void {
  if (from === to) return
  const scope = graphScopeOf(graph)
  const store = useLinkPresentationStore()
  for (const link of getters(graph, { ...output, label: from }))
    store.patch(scope, link.id, { label: to })
}

function claimName(graph: LGraph, output: SlotRef, label: string): string {
  const unique = addName(graph, output, label)
  relabelGetters(graph, output, label, unique)
  return unique
}

const claimedLabels = new WeakMap<LGraphNode, Map<string, string>>()

/** The name a getter labeled `label` shows once `claimOutputNames` renamed its output's names, as a pasted getter of a pasted setter. */
export function claimedLabel(
  node: LGraphNode,
  slot: number,
  label: string
): string {
  return claimedLabels.get(node)?.get(`${slot}:${label}`) ?? label
}

function removeName(graph: NameGraph, output: SlotRef, label: string): void {
  writeNames(
    graph,
    output,
    storedNames(graph, output).filter((stored) => stored.label !== label)
  )
}

/** The names each output of a node holds, by slot. */
export function readOutputNames(
  graph: Pick<LGraph, 'rootGraph'>,
  node: Pick<LGraphNode, 'id' | 'outputs'>
): (readonly OutputName[] | undefined)[] {
  const store = useOutputNameStore()
  return outputKeys(graph, node).map((key) => store.get(key))
}

/** Moves a node's output names as its outputs moved, like their links: output `i` takes `previous[sources[i]]`, read by `readOutputNames` before the move, and names no source points at are dropped. */
export function followOutputMoves(
  graph: NameGraph,
  node: Pick<LGraphNode, 'id' | 'outputs'>,
  previous: readonly (readonly OutputName[] | undefined)[],
  sources: readonly (number | undefined)[]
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

function getters(graph: LGraph, { node, slot, label }: NamedSlot): LLink[] {
  const scope = graphScopeOf(graph)
  const store = useLinkPresentationStore()
  return outputLinks(graph, node.id, slot).filter(
    (link) => labelOf(store.getPresentation(scope, link.id)) === label
  )
}

/** The name a getter gets: the label of a hidden link, or undefined for any other link. */
export function getterLabel(graph: LGraph, link: LLink): string | undefined {
  return labelOf(
    useLinkPresentationStore().getPresentation(graphScopeOf(graph), link.id)
  )
}

/** Whether a hidden link is a getter of a name its output no longer holds, like a Get node whose Set node is gone. */
export function isUnboundGetter(
  graph: LGraph,
  link: LLink,
  presentation: Readonly<LinkPresentation> | undefined
): boolean {
  const label = labelOf(presentation)
  const node = graph.getNodeById(link.origin_id)
  return (
    !!label &&
    !!node &&
    !getOutputLabels(graph, { node, slot: link.origin_slot }).includes(label)
  )
}

/** Names that no getter shows, each drawn as its own nametag at the output like a Set node without Getters. */
export function getUnshownOutputNames(graph: LGraph): NamedSlot[] {
  const store = useOutputNameStore()
  return graph.nodes.flatMap((node) =>
    store.hasNode(graph.rootGraph.id, node.id)
      ? node.outputs.flatMap((_, slot) =>
          getOutputLabels(graph, { node, slot })
            .map((label) => ({ node, slot, label }))
            .filter((named) => !getters(graph, named).length)
        )
      : []
  )
}

/** Same-type names that other outputs hold with getters, which `output` can take over. */
export function getSetterCandidateNames(
  graph: LGraph,
  output: SlotRef
): NamedSlot[] {
  const own = new Set(getOutputLabels(graph, output))
  return sameTypeNames(graph, output)
    .map(({ node, slot, label }) => ({ node, slot, label }))
    .filter((named) => !own.has(named.label) && getters(graph, named).length)
}

function moveOutputName(graph: LGraph, from: NamedSlot, to: SlotRef): void {
  if (isSameSlot(from, to) || !canHoldOutputName(to.node)) return
  removeName(graph, from, from.label)
  claimName(graph, to, from.label)
}

/** Gives an output the name shown by a getter now leaving it, as when converting a setter into a subgraph moves its getters onto the subgraph node. */
export function inheritOutputName(
  graph: LGraph,
  presentation: Readonly<LinkPresentation> | undefined,
  output: SlotRef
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
      const node = graph.getNodeById(link.origin_id)
      if (node)
        inheritOutputName(
          graph,
          presentations.getPresentation(scope, link.id),
          {
            node,
            slot: link.origin_slot
          }
        )
    }
  }
}

/** Whether a link may move to an output of `node`: a getter only moves to a node that can hold its name. */
export function canMoveLinkTo(
  node: Pick<LGraphNode, 'type'>,
  presentation: Readonly<LinkPresentation> | undefined
): boolean {
  return !labelOf(presentation) || canHoldOutputName(node)
}

/** After a link moves to another output, moves the name it shows with it once no getter of that name is left behind. */
export function carryOutputName(
  graph: LGraph,
  presentation: Readonly<LinkPresentation> | undefined,
  from: SlotRef,
  to: SlotRef
): void {
  const label = labelOf(presentation)
  if (!label || !getOutputLabels(graph, from).includes(label)) return
  const named = { ...from, label }
  if (!getters(graph, named).length) moveOutputName(graph, named, to)
}

function connectGetter(
  graph: LGraph,
  output: SlotRef,
  input: SlotRef,
  label: string
): void {
  if (!canHoldOutputName(output.node) || !canHoldOutputName(input.node)) return
  const link = output.node.connectSlots(
    output.node.outputs[output.slot],
    input.node,
    input.node.inputs[input.slot],
    undefined
  )
  if (!link) return
  useLinkPresentationStore().patch(graphScopeOf(graph), link.id, {
    hidden: true,
    label: (label && claimName(graph, output, label)) || undefined
  })
}

/** The name a getter from `output` shows when none is picked: its first name, else its slot's label. */
export function defaultOutputLabel(graph: LGraph, output: SlotRef): string {
  const slot = output.node.outputs[output.slot]
  return (
    getOutputLabels(graph, output)[0] ??
    (slot.label || slot.localized_name || slot.name)
  )
}

/** Connects a getter of the name `label` from an output to an input, naming the output with it if needed, as one undo step. */
export function connectWithHiddenLink(
  host: LinkMutationHost,
  graph: LGraph,
  output: SlotRef,
  input: SlotRef,
  label = defaultOutputLabel(graph, output)
): void {
  mutateLink(host, () => connectGetter(graph, output, input, label))
}

function moveGetters(graph: LGraph, from: NamedSlot, to: SlotRef): void {
  const scope = graphScopeOf(graph)
  const toSlot = to.node.outputs[to.slot]
  for (const link of getters(graph, from)) {
    const input = graph.getNodeById(link.target_id)
    const inputSlot = input?.inputs[link.target_slot]
    if (
      !input ||
      !inputSlot ||
      !to.node.canConnectTo(input, inputSlot, toSlot)
    ) {
      graph.removeLink(link.id)
      continue
    }
    const presentation = useLinkPresentationStore().getPresentation(
      scope,
      link.id
    )
    const moved = to.node.connectSlots(toSlot, input, inputSlot, undefined)
    transferLinkPresentation(scope, presentation, moved?.id)
  }
}

function rebind(graph: LGraph, holder: NamedSlot, output: SlotRef): void {
  if (!canHoldOutputName(output.node)) return
  moveGetters(graph, holder, output)
  moveOutputName(graph, holder, output)
}

function adoptUnlabelledLinks(graph: LGraph, output: SlotRef, label: string) {
  const scope = graphScopeOf(graph)
  const store = useLinkPresentationStore()
  for (const link of outputLinks(graph, output.node.id, output.slot)) {
    const presentation = store.getPresentation(scope, link.id)
    if (presentation?.hidden && !labelOf(presentation))
      store.patch(scope, link.id, { label })
  }
}

/**
 * Adds a name to an output as one undo step; its unlabelled hidden links become getters of it.
 * Taking a name another output of the same type holds rebinds it: that output's getters move here and it loses the name.
 * A name an output of another type holds is taken as the first free `name#n`.
 */
export function setOutputName(
  host: LinkMutationHost,
  graph: LGraph,
  output: SlotRef,
  value: string
): void {
  const label = value.trim()
  if (!label || !canHoldOutputName(output.node)) return
  mutateLink(host, () => {
    const holder = sameTypeNames(graph, output).find(
      (named) => named.label === label
    )
    if (holder) rebind(graph, holder, output)
    adoptUnlabelledLinks(
      graph,
      output,
      holder?.label ?? claimName(graph, output, label)
    )
  })
}

/** Removes a name from an output and disconnects its getters, like deleting a Set node, as one undo step. */
export function removeOutputName(
  host: LinkMutationHost,
  graph: LGraph,
  named: NamedSlot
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
  holder: NamedSlot,
  output: SlotRef
): void {
  mutateLink(host, () => rebind(graph, holder, output))
}

function subgraphInputOf(graph: LGraph, link: LLink) {
  return isSubgraph(graph) && link.origin_id === graph.inputNode.id
    ? { subgraph: graph, input: graph.inputs[link.origin_slot] }
    : undefined
}

/** Relabels hidden links as one undo step; their outputs gain the new name and lose an old one no getter shows any more, and a subgraph input they read takes the new name with all its getters. */
export function renameNamedLinks(
  host: LinkMutationHost,
  graph: LGraph,
  linkIds: readonly LinkId[],
  value: string
): void {
  const label = value.trim() || undefined
  const scope = graphScopeOf(graph)
  const store = useLinkPresentationStore()
  mutateLink(host, () => {
    const renamed = linkIds.flatMap((linkId) => {
      const link = graph.getLink(linkId)
      const read = link && subgraphInputOf(graph, link)
      if (read && label) {
        read.subgraph.renameInput(read.input, label)
        return []
      }
      const node = link && graph.getNodeById(link.origin_id)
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
      ({ node, slot }) => `${node.id}:${slot}`
    ))
      claimName(graph, output, label)
  })
}

/** Hides every link from the nodes' outputs as a getter of its output's name, naming unnamed outputs after their slot, as one undo step. */
export function convertOutputsToNamedLinks(
  host: LinkMutationHost,
  graph: LGraph,
  nodes: readonly LGraphNode[]
): boolean {
  const scope = graphScopeOf(graph)
  const store = useLinkPresentationStore()
  const outputs = nodes.filter(canHoldOutputName).flatMap((node) =>
    node.outputs.flatMap((_, slot) => {
      const links = outputLinks(graph, node.id, slot).filter((link) => {
        const target = graph.getNodeById(link.target_id)
        return (
          !!target &&
          canHoldOutputName(target) &&
          !labelOf(store.getPresentation(scope, link.id))
        )
      })
      return links.length ? [{ node, slot, links }] : []
    })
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
