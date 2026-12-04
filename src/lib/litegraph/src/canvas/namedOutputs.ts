import type { LGraph, LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { INodeSlot } from '@comfyorg/graph-model/interfaces'

import { LiteGraph } from '@/lib/litegraph/src/litegraphInstance'
import { inputHasLink, outputLinkIds } from '@/lib/litegraph/src/node/slotLinks'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import {
  getStoredOutputName,
  setStoredOutputName
} from '@/stores/outputNameStore'

import { mutateLink } from './linkVisibility'
import type { LinkMutationHost } from './linkVisibility'

interface SlotRef {
  nodeId: NodeId
  slot: number
}

/** One entry of a slot picker: an action, or a group of further entries. */
export interface SlotPickerEntry {
  label: string
  action?: () => void
  children?: SlotPickerEntry[]
}

function slotDisplayName(slot: INodeSlot): string {
  return slot.label || slot.localized_name || slot.name
}

function nodeLabel(node: LGraphNode): string {
  return `${node.title} #${node.id}`
}

function byLabel(a: { label: string }, b: { label: string }): number {
  return a.label.localeCompare(b.label)
}

/** The name an output passes to its hidden links: its own, else the label of its first hidden link. */
export function getOutputName(
  graph: LGraph,
  nodeId: NodeId,
  slot: number
): string | undefined {
  const own = getStoredOutputName(graph, nodeId, slot)
  if (own) return own
  const scope = graphScopeOf(graph)
  const presentations = useLinkPresentationStore()
  for (const linkId of outputLinkIds(graph, nodeId, slot)) {
    const presentation = presentations.getPresentation(scope, linkId)
    const label = presentation?.hidden ? presentation.label?.trim() : undefined
    if (label) return label
  }
}

/** Connects an output to an input with a hidden link carrying the output's name, as one undo step. */
export function connectWithHiddenLink(
  host: LinkMutationHost,
  graph: LGraph,
  output: SlotRef,
  input: SlotRef
): boolean {
  const outputNode = graph.getNodeById(output.nodeId)
  const inputNode = graph.getNodeById(input.nodeId)
  const outputSlot = outputNode?.outputs[output.slot]
  const inputSlot = inputNode?.inputs[input.slot]
  if (!outputNode || !inputNode || !outputSlot || !inputSlot) return false
  let connected = false
  mutateLink(host, () => {
    const link = outputNode.connectSlots(
      outputSlot,
      inputNode,
      inputSlot,
      undefined
    )
    if (!link) return
    useLinkPresentationStore().patch(graphScopeOf(graph), link.id, {
      hidden: true
    })
    const name =
      getStoredOutputName(graph, output.nodeId, output.slot) ??
      setStoredOutputName(
        graph,
        outputNode,
        output.slot,
        getOutputName(graph, output.nodeId, output.slot) ??
          slotDisplayName(outputSlot)
      )
    relabelHiddenLinks(graph, output, name)
    connected = true
  })
  return connected
}

function relabelHiddenLinks(
  graph: LGraph,
  output: SlotRef,
  name: string | undefined
): void {
  const scope = graphScopeOf(graph)
  const presentations = useLinkPresentationStore()
  for (const linkId of outputLinkIds(graph, output.nodeId, output.slot)) {
    if (presentations.getPresentation(scope, linkId)?.hidden)
      presentations.patch(scope, linkId, { label: name })
  }
}

/** Names an output and renames its hidden links, as one undo step; a blank name clears it. */
export function setOutputName(
  host: LinkMutationHost,
  graph: LGraph,
  output: SlotRef,
  value: string
): void {
  const node = graph.getNodeById(output.nodeId)
  if (!node) return
  mutateLink(host, () => {
    relabelHiddenLinks(
      graph,
      output,
      setStoredOutputName(graph, node, output.slot, value)
    )
  })
}

/** Named outputs a normal link could connect to the input, grouped by name; each says which node it comes from. */
export function getNamedOutputPicker(
  graph: LGraph,
  input: SlotRef,
  pick: (output: SlotRef) => void
): SlotPickerEntry[] {
  const inputSlot = graph.getNodeById(input.nodeId)?.inputs[input.slot]
  if (!inputSlot) return []
  const groups = new Map<string, SlotPickerEntry[]>()
  for (const node of graph.nodes) {
    if (node.id === input.nodeId) continue
    for (const [slot, output] of node.outputs.entries()) {
      const name = getOutputName(graph, node.id, slot)
      if (!name || !LiteGraph.isValidConnection(output.type, inputSlot.type))
        continue
      const entry = {
        label: nodeLabel(node),
        action: () => pick({ nodeId: node.id, slot })
      }
      groups.set(name, [...(groups.get(name) ?? []), entry])
    }
  }
  return [...groups]
    .map(([name, sources]): SlotPickerEntry => {
      if (sources.length > 1)
        return { label: name, children: sources.sort(byLabel) }
      return {
        label: `${name} (${sources[0].label})`,
        action: sources[0].action
      }
    })
    .sort(byLabel)
}

/** Unconnected inputs on other nodes that a normal link from the output could reach, grouped by node. */
export function getInputTargetPicker(
  graph: LGraph,
  output: SlotRef,
  pick: (input: SlotRef) => void
): SlotPickerEntry[] {
  const outputSlot = graph.getNodeById(output.nodeId)?.outputs[output.slot]
  if (!outputSlot) return []
  return graph.nodes
    .filter((node) => node.id !== output.nodeId)
    .map((node): SlotPickerEntry => {
      const children = node.inputs.flatMap((input, slot) =>
        !inputHasLink(graph, node.id, slot) &&
        LiteGraph.isValidConnection(outputSlot.type, input.type)
          ? [
              {
                label: slotDisplayName(input),
                action: () => pick({ nodeId: node.id, slot })
              }
            ]
          : []
      )
      return { label: nodeLabel(node), children }
    })
    .filter(({ children }) => children?.length)
    .sort(byLabel)
}
