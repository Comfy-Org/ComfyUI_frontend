import type { LGraph, LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { LinkPresentation } from '@comfyorg/graph-model/linkPresentation'
import { uniqueName } from '@comfyorg/graph-model/widgetId'

import { transferLinkPresentation } from '@/core/graph/transferLinkPresentation'
import { mutateLink } from '@/lib/litegraph/src/canvas/linkVisibility'
import type { LinkMutationHost } from '@/lib/litegraph/src/canvas/linkVisibility'
import { outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import { outputKeys, useOutputNameStore } from '@/stores/outputNameStore'

/** A slot of a node, by index. */
export interface SlotRef {
  node: LGraphNode
  slot: number
}

type NameGraph = Pick<LGraph, 'rootGraph' | 'nodes'>

function storedName(graph: Pick<LGraph, 'rootGraph'>, { node, slot }: SlotRef) {
  return useOutputNameStore().get(outputKeys(graph, node)[slot])
}

/** The label of an output's name, which its hidden links and the pickers show. */
export function getOutputLabel(
  graph: Pick<LGraph, 'rootGraph'>,
  output: SlotRef
): string | undefined {
  return storedName(graph, output)?.label
}

function sameTypeNames(graph: NameGraph, output: SlotRef) {
  const type = String(output.node.outputs[output.slot]?.type)
  return graph.nodes.flatMap((node) =>
    node.outputs.flatMap((candidate, slot) => {
      if (
        (node === output.node && slot === output.slot) ||
        String(candidate.type) !== type
      )
        return []
      const stored = storedName(graph, { node, slot })
      return stored ? [{ node, slot, name: stored.name }] : []
    })
  )
}

function writeName(
  graph: NameGraph,
  output: SlotRef,
  label: string | undefined,
  name = label
): void {
  const key = outputKeys(graph, output.node)[output.slot]
  if (!label || !name) {
    useOutputNameStore().set(key, undefined)
    return
  }
  const taken = new Set(sameTypeNames(graph, output).map(({ name }) => name))
  useOutputNameStore().set(key, {
    name: taken.has(name) ? uniqueName(label, (c) => taken.has(c)) : name,
    label
  })
}

/** Gives a node's outputs new names where another output of the same type in the graph holds theirs. */
export function claimOutputNames(graph: NameGraph, node: LGraphNode): void {
  for (const slot of node.outputs.keys()) {
    const stored = storedName(graph, { node, slot })
    if (stored) writeName(graph, { node, slot }, stored.label, stored.name)
  }
}

/** Renames an output slot, keeping the name given to each of the node's outputs. */
export function renameOutputSlot(
  node: LGraphNode,
  slot: number,
  name: string
): void {
  const { graph } = node
  if (!graph) {
    node.outputs[slot].name = name
    return
  }
  const store = useOutputNameStore()
  const previous = outputKeys(graph, node)
  const names = previous.map((key) => store.get(key))
  node.outputs[slot].name = name
  for (const key of previous) store.set(key, undefined)
  outputKeys(graph, node).forEach((key, index) => store.set(key, names[index]))
}

function namedHiddenLinks(graph: LGraph, { node, slot }: SlotRef) {
  const scope = graphScopeOf(graph)
  return outputLinks(graph, node.id, slot).filter((link) =>
    showsOutputName(useLinkPresentationStore().getPresentation(scope, link.id))
  )
}

/** Named outputs whose name no hidden link shows, which carry their own nametag like a Set node. */
export function getUnshownOutputNames(
  graph: LGraph
): (SlotRef & { label: string })[] {
  const store = useOutputNameStore()
  return graph.nodes.flatMap((node) =>
    store.hasNode(graph.rootGraph.id, node.id)
      ? node.outputs.flatMap((_, slot) => {
          const label = getOutputLabel(graph, { node, slot })
          return label && !namedHiddenLinks(graph, { node, slot }).length
            ? [{ node, slot, label }]
            : []
        })
      : []
  )
}

/** Names other outputs of the same type hold while hidden links show them, which `output` can take over. */
export function getTakeableOutputNames(
  graph: LGraph,
  output: SlotRef
): (SlotRef & { label: string })[] {
  return sameTypeNames(graph, output).flatMap((holder) => {
    const label = getOutputLabel(graph, holder)
    return label && namedHiddenLinks(graph, holder).length
      ? [{ node: holder.node, slot: holder.slot, label }]
      : []
  })
}

function showsOutputName(
  presentation: Readonly<LinkPresentation> | undefined
): boolean {
  return !!presentation?.hidden && !presentation.label?.trim()
}

function moveOutputName(graph: LGraph, from: SlotRef, to: SlotRef): void {
  const stored = storedName(graph, from)
  if (!stored || (from.node === to.node && from.slot === to.slot)) return
  writeName(graph, from, undefined)
  writeName(graph, to, stored.label)
}

/** After a link moves to another output, moves the old output's name with it once no link left there shows the name. */
export function carryOutputName(
  graph: LGraph,
  presentation: Readonly<LinkPresentation> | undefined,
  from: SlotRef,
  to: SlotRef
): void {
  if (presentation?.label?.trim() || namedHiddenLinks(graph, from).length)
    return
  moveOutputName(graph, from, to)
}

/** Connects an output to an input with a hidden link, naming an unnamed output after its slot, as one undo step. */
export function connectWithHiddenLink(
  host: LinkMutationHost,
  graph: LGraph,
  output: SlotRef,
  input: SlotRef
): void {
  const outputSlot = output.node.outputs[output.slot]
  const inputSlot = input.node.inputs[input.slot]
  mutateLink(host, () => {
    const link = output.node.connectSlots(
      outputSlot,
      input.node,
      inputSlot,
      undefined
    )
    if (!link) return
    useLinkPresentationStore().patch(graphScopeOf(graph), link.id, {
      hidden: true
    })
    if (!storedName(graph, output))
      writeName(
        graph,
        output,
        outputSlot.label || outputSlot.localized_name || outputSlot.name
      )
  })
}

function moveNamedLinks(graph: LGraph, from: SlotRef, to: SlotRef): void {
  const scope = graphScopeOf(graph)
  const toSlot = to.node.outputs[to.slot]
  for (const link of namedHiddenLinks(graph, from)) {
    const input = graph.getNodeById(link.target_id)
    const inputSlot = input?.inputs[link.target_slot]
    if (!input || !inputSlot || !to.node.canConnectTo(input, inputSlot, toSlot))
      continue
    const presentation = useLinkPresentationStore().getPresentation(
      scope,
      link.id
    )
    const moved = to.node.connectSlots(toSlot, input, inputSlot, undefined)
    transferLinkPresentation(scope, presentation, moved?.id)
  }
}

/**
 * Names an output, which its hidden links show, as one undo step; a blank name clears it.
 * Taking a name another output of the same type holds rebinds it: that output's named links move here and it loses the name.
 */
export function setOutputName(
  host: LinkMutationHost,
  graph: LGraph,
  output: SlotRef,
  value: string
): void {
  const label = value.trim()
  mutateLink(host, () => {
    const holder = sameTypeNames(graph, output).find(
      ({ name }) => name === label
    )
    if (holder) rebind(graph, holder, output)
    else writeName(graph, output, label || undefined)
  })
}

function rebind(graph: LGraph, holder: SlotRef, output: SlotRef): void {
  moveNamedLinks(graph, holder, output)
  moveOutputName(graph, holder, output)
}

/** Moves the name `holder` gives its output, with the hidden links that show it, onto `output`, as one undo step. */
export function takeOutputName(
  host: LinkMutationHost,
  graph: LGraph,
  holder: SlotRef,
  output: SlotRef
): void {
  mutateLink(host, () => rebind(graph, holder, output))
}
