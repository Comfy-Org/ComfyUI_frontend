import type { LGraph, LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { INodeSlot } from '@comfyorg/graph-model/interfaces'
import { groupBy } from 'es-toolkit'

import { LiteGraph } from '@/lib/litegraph/src/litegraphInstance'
import { inputHasLink } from '@/lib/litegraph/src/node/slotLinks'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import {
  findOutputHoldingName,
  getOutputName,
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
  submenu?: SlotPickerEntry[]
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

/** Connects an output to an input with a hidden link, naming an unnamed output after its slot, as one undo step. */
export function connectWithHiddenLink(
  host: LinkMutationHost,
  graph: LGraph,
  output: SlotRef,
  input: SlotRef
): void {
  const outputNode = graph.getNodeById(output.nodeId)
  const inputNode = graph.getNodeById(input.nodeId)
  const outputSlot = outputNode?.outputs[output.slot]
  const inputSlot = inputNode?.inputs[input.slot]
  if (!outputNode || !inputNode || !outputSlot || !inputSlot) return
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
    if (!getOutputName(graph, output.nodeId, output.slot))
      setStoredOutputName(
        graph,
        outputNode,
        output.slot,
        slotDisplayName(outputSlot)
      )
  })
}

function moveNamedLinks(
  graph: LGraph,
  from: { node: LGraphNode; slot: number },
  to: { node: LGraphNode; slot: number }
): void {
  const scope = graphScopeOf(graph)
  const presentations = useLinkPresentationStore()
  const targets = (from.node.outputs[from.slot].links ?? []).flatMap((id) => {
    const link = graph.getLink(id)
    const presentation = link && presentations.getPresentation(scope, id)
    const input = link && graph.getNodeById(link.target_id)
    return presentation?.hidden && !presentation.label && input
      ? [{ input, slot: link.target_slot }]
      : []
  })
  for (const { input, slot } of targets) {
    const link = to.node.connectSlots(
      to.node.outputs[to.slot],
      input,
      input.inputs[slot],
      undefined
    )
    if (link) presentations.patch(scope, link.id, { hidden: true })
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
  const node = graph.getNodeById(output.nodeId)
  if (!node) return
  mutateLink(host, () => {
    const holder = findOutputHoldingName(graph, node, output.slot, value.trim())
    if (holder) {
      moveNamedLinks(graph, holder, { node, slot: output.slot })
      setStoredOutputName(graph, holder.node, holder.slot, undefined)
    }
    setStoredOutputName(graph, node, output.slot, value)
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
  const sources = graph.nodes.flatMap((node) =>
    node.id === input.nodeId
      ? []
      : node.outputs.flatMap((output, slot) => {
          const name = getOutputName(graph, node.id, slot)
          return name &&
            LiteGraph.isValidConnection(output.type, inputSlot.type)
            ? [
                {
                  name,
                  label: nodeLabel(node),
                  action: () => pick({ nodeId: node.id, slot })
                }
              ]
            : []
        })
  )
  return Object.entries(groupBy(sources, ({ name }) => name))
    .map(([name, sources]): SlotPickerEntry => {
      if (sources.length > 1)
        return { label: name, submenu: sources.sort(byLabel) }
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
      const submenu = node.inputs.flatMap((input, slot) =>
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
      return { label: nodeLabel(node), submenu }
    })
    .filter(({ submenu }) => submenu?.length)
    .sort(byLabel)
}
