import type {
  LGraph,
  LGraphNode,
  LLink,
  Subgraph,
  SubgraphInput,
  SubgraphNode
} from '@comfyorg/graph-model/entityRegistry'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { INodeSlot } from '@comfyorg/graph-model/interfaces'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'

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
    const levels = chain.slice(0, depth).map((level) => ({
      ...level,
      input: level.subgraph.addInput(
        nextUniqueName(
          name,
          level.subgraph.inputs.map(({ name }) => name)
        ),
        String(outputSlot.type)
      )
    }))
    const links = linkThroughLevels(
      (node, slot) =>
        outputNode.connectSlots(outputSlot, node, slot, undefined) ?? undefined,
      outputGraph,
      levels,
      { graph, node: inputNode, slot: inputSlot }
    )
    if (!links) {
      for (const { subgraph, input } of levels) subgraph.removeInput(input)
      return
    }
    const names = useOutputNameStore()
    const scope = graphScopeOf(outputGraph)
    if (!names.getName(scope, output.nodeId, output.slot))
      names.setName(scope, output.nodeId, output.slot, name)
    for (const { graph, link } of links) hideWithName(graph, link.id, name)
    connected = true
  })
  return connected
}

type ConnectTo = (node: LGraphNode, slot: INodeInputSlot) => LLink | undefined

interface LinkedLevel {
  graph: LGraph
  link: LLink
}

function linkThroughLevels(
  connectFromOutput: ConnectTo,
  outputGraph: LGraph,
  levels: (HostLevel & { input: SubgraphInput })[],
  target: { graph: LGraph; node: LGraphNode; slot: INodeInputSlot }
): LinkedLevel[] | undefined {
  const linked: LinkedLevel[] = []
  let connect = connectFromOutput
  let connectGraph = outputGraph
  for (const level of [...levels].reverse()) {
    const hostInput = hostInputOf(level.host, level.input)
    const link = hostInput && connect(level.host, hostInput)
    if (!link) return
    linked.push({ graph: connectGraph, link })
    connect = (node, slot) => level.input.connect(slot, node)
    connectGraph = level.subgraph
  }
  const link = connect(target.node, target.slot)
  if (!link) return
  return [...linked, { graph: target.graph, link }]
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
    relabelHiddenLinks(
      graph,
      outputLinkIds(graph, output.nodeId, output.slot),
      name
    )
  })
}

function relabelHiddenLinks(
  graph: LGraph,
  linkIds: readonly LinkId[],
  name: string | undefined,
  previous?: string
): void {
  const scope = graphScopeOf(graph)
  const presentations = useLinkPresentationStore()
  for (const linkId of linkIds) {
    const presentation = presentations.getPresentation(scope, linkId)
    if (!presentation?.hidden) continue
    if (previous !== undefined && presentation.label !== previous) continue
    presentations.patch(scope, linkId, { label: name })
    const inner = innerLinks(graph, linkId)
    if (inner)
      relabelHiddenLinks(inner.graph, inner.linkIds, name, presentation.label)
  }
}

function innerLinks(
  graph: LGraph,
  linkId: LinkId
): { graph: LGraph; linkIds: readonly LinkId[] } | undefined {
  const link = graph.getLink(linkId)
  if (!link) return
  const node = graph.getNodeById(link.target_id)
  if (!node?.isSubgraphNode()) return
  const subgraphInput = node.inputs[link.target_slot]?._subgraphSlot
  if (subgraphInput)
    return { graph: node.subgraph, linkIds: subgraphInput.linkIds }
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
