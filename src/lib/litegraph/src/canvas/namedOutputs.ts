import type {
  LGraph,
  LGraphNode,
  Subgraph,
  SubgraphInput,
  SubgraphNode
} from '@comfyorg/graph-model/entityRegistry'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { INodeSlot } from '@comfyorg/graph-model/interfaces'

import { groupBy } from 'es-toolkit'

import { t } from '@/i18n'
import { LiteGraph } from '@/lib/litegraph/src/litegraphInstance'
import { nextUniqueName } from '@/lib/litegraph/src/strings'
import { hostInputOf } from '@/lib/litegraph/src/subgraph/hostInput'
import { inputHasLink, outputLinkIds } from '@/lib/litegraph/src/node/slotLinks'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import { useOutputNameStore } from '@/stores/outputNameStore'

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
  const scope = graphScopeOf(graph)
  const own = useOutputNameStore().getName(scope, nodeId, slot)
  if (own) return own
  const presentations = useLinkPresentationStore()
  for (const linkId of outputLinkIds(graph, nodeId, slot)) {
    const presentation = presentations.getPresentation(scope, linkId)
    const label = presentation?.hidden ? presentation.label?.trim() : undefined
    if (label) return label
  }
}

interface HostLevel {
  graph: LGraph
  subgraph: Subgraph
  host: SubgraphNode
}

function soleHost(graph: LGraph): HostLevel | undefined {
  const root = graph.rootGraph
  const subgraph = root.subgraphs.get(graph.id)
  if (!subgraph) return
  const hosts = [root, ...root.subgraphs.values()].flatMap((owner) =>
    owner.nodes
      .filter(
        (node): node is SubgraphNode =>
          node.isSubgraphNode() && node.subgraph === subgraph
      )
      .map((host) => ({ graph: owner, subgraph, host }))
  )
  return hosts.length === 1 ? hosts[0] : undefined
}

/** The graphs enclosing a subgraph, innermost first, while each level has exactly one host node. */
function hostChain(graph: LGraph): HostLevel[] {
  const level = graph === graph.rootGraph ? undefined : soleHost(graph)
  return level ? [level, ...hostChain(level.graph)] : []
}

function hideWithName(graph: LGraph, linkId: LinkId, name: string): void {
  useLinkPresentationStore().patch(graphScopeOf(graph), linkId, {
    hidden: true,
    label: name
  })
}

/**
 * Connects an output to an input with hidden links carrying the output's
 * name, as one undo step. An output in an enclosing graph reaches the input
 * through a new subgraph input at each level.
 */
export function connectWithHiddenLink(
  host: LinkMutationHost,
  graph: LGraph,
  output: SlotRef,
  input: SlotRef,
  outputGraph: LGraph = graph
): boolean {
  const chain = hostChain(graph)
  const depth =
    outputGraph === graph
      ? 0
      : chain.findIndex((level) => level.graph === outputGraph) + 1
  const outputNode = outputGraph.getNodeById(output.nodeId)
  const inputNode = graph.getNodeById(input.nodeId)
  const outputSlot = outputNode?.outputs[output.slot]
  const inputSlot = inputNode?.inputs[input.slot]
  if (outputGraph !== graph && depth === 0) return false
  if (!outputNode || !inputNode || !outputSlot || !inputSlot) return false
  if (!LiteGraph.isValidConnection(outputSlot.type, inputSlot.type))
    return false
  let connected = false
  mutateLink(host, () => {
    const name =
      getOutputName(outputGraph, output.nodeId, output.slot) ??
      slotDisplayName(outputSlot)
    const created: { subgraph: Subgraph; input: SubgraphInput }[] = []
    let target = { graph, node: inputNode, slot: inputSlot }
    for (const level of chain.slice(0, depth)) {
      const subgraphInput = level.subgraph.addInput(
        nextUniqueName(
          name,
          level.subgraph.inputs.map(({ name }) => name)
        ),
        String(outputSlot.type)
      )
      created.push({ subgraph: level.subgraph, input: subgraphInput })
      const innerLink = subgraphInput.connect(target.slot, target.node)
      const hostInput = hostInputOf(level.host, subgraphInput)
      if (!innerLink || !hostInput) break
      hideWithName(target.graph, innerLink.id, name)
      target = { graph: level.graph, node: level.host, slot: hostInput }
    }
    const link =
      target.graph === outputGraph
        ? outputNode.connectSlots(
            outputSlot,
            target.node,
            target.slot,
            undefined
          )
        : undefined
    if (!link) {
      for (const { subgraph, input } of created.reverse())
        subgraph.removeInput(input)
      return
    }
    const names = useOutputNameStore()
    const scope = graphScopeOf(outputGraph)
    if (!names.getName(scope, output.nodeId, output.slot))
      names.setName(scope, output.nodeId, output.slot, name)
    hideWithName(outputGraph, link.id, name)
    connected = true
  })
  return connected
}

/** Names an output and renames its hidden links, as one undo step; a blank name clears it. */
export function setOutputName(
  host: LinkMutationHost,
  graph: LGraph,
  output: SlotRef,
  value: string
): void {
  const scope = graphScopeOf(graph)
  const name = value.trim() || undefined
  mutateLink(host, () => {
    useOutputNameStore().setName(scope, output.nodeId, output.slot, name)
    const presentations = useLinkPresentationStore()
    for (const linkId of outputLinkIds(graph, output.nodeId, output.slot)) {
      if (presentations.getPresentation(scope, linkId)?.hidden)
        presentations.patch(scope, linkId, { label: name })
    }
  })
}

function graphLabel(graph: LGraph): string {
  return (
    graph.rootGraph.subgraphs.get(graph.id)?.name ?? t('contextMenu.Root Graph')
  )
}

/**
 * Named outputs a normal link could connect to the input, grouped by name;
 * each says which node it comes from. Outputs in enclosing graphs are offered
 * too, labelled with their graph.
 */
export function getNamedOutputPicker(
  graph: LGraph,
  input: SlotRef,
  pick: (output: SlotRef, outputGraph: LGraph) => void
): SlotPickerEntry[] {
  const inputSlot = graph.getNodeById(input.nodeId)?.inputs[input.slot]
  if (!inputSlot) return []
  const levels = [
    { graph, excluded: input.nodeId, suffix: '' },
    ...hostChain(graph).map((level) => ({
      graph: level.graph,
      excluded: level.host.id,
      suffix: ` · ${graphLabel(level.graph)}`
    }))
  ]
  const groups = groupBy(
    levels.flatMap((level) =>
      namedSources(level, inputSlot, (output) => pick(output, level.graph))
    ),
    ({ name }) => name
  )
  return Object.entries(groups)
    .map(([name, sources]) => groupEntry(name, sources))
    .sort(byLabel)
}

interface NamedSource {
  name: string
  entry: SlotPickerEntry
}

function namedSources(
  level: { graph: LGraph; excluded: NodeId; suffix: string },
  inputSlot: INodeSlot,
  pick: (output: SlotRef) => void
): NamedSource[] {
  return level.graph.nodes
    .filter((node) => node.id !== level.excluded)
    .flatMap((node) =>
      node.outputs.flatMap((output, slot): NamedSource[] => {
        const name = getOutputName(level.graph, node.id, slot)
        if (!name || !LiteGraph.isValidConnection(output.type, inputSlot.type))
          return []
        const label = nodeLabel(node) + level.suffix
        return [
          {
            name,
            entry: { label, action: () => pick({ nodeId: node.id, slot }) }
          }
        ]
      })
    )
}

function groupEntry(name: string, sources: NamedSource[]): SlotPickerEntry {
  const entries = sources.map(({ entry }) => entry)
  if (entries.length > 1)
    return { label: name, children: entries.sort(byLabel) }
  return { label: `${name} (${entries[0].label})`, action: entries[0].action }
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
