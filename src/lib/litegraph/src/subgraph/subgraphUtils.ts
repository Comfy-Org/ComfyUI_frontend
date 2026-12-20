import type {
  LGraph,
  SubgraphId,
  ResolvedConnection,
  GraphOrSubgraph,
  Subgraph,
  SubgraphInput,
  SubgraphNode,
  SubgraphOutput,
} from '@comfyorg/graph-model/entityRegistry'
import { isEqual, partition } from 'es-toolkit'

import { LGraphGroup } from '@/lib/litegraph/src/LGraphGroup'
import { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { LLink, slotFloatingLinks } from '@/lib/litegraph/src/LLink'

import {
  inputLinkId,
  outputLinkIds,
  updateLinkEndpoints,
} from '@/lib/litegraph/src/node/slotLinks'
import { Reroute } from '@/lib/litegraph/src/Reroute'
import type { RerouteId } from '@comfyorg/graph-model/rerouteId'
import { toRerouteId } from '@comfyorg/graph-model/rerouteId'
import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'
import type { Positionable } from '@comfyorg/graph-model/interfaces'
import type { INodeOutputSlot } from '@comfyorg/graph-model/slots'
import { createUuidv4 } from '@/utils/uuid'
import { nextUniqueName } from '@/lib/litegraph/src/strings'
import { UNASSIGNED_NODE_ID } from '@comfyorg/graph-model/nodeId'
import type {
  ISerialisedNode,
  SerialisableLLink,
  SubgraphIO,
} from '@comfyorg/graph-model/serialisation'

import { SubgraphInputNode } from './SubgraphInputNode'

import { SubgraphOutputNode } from './SubgraphOutputNode'

interface FilteredItems {
  nodes: Set<LGraphNode>
  reroutes: Set<Reroute>
  groups: Set<LGraphGroup>
  subgraphInputNodes: Set<SubgraphInputNode>
  subgraphOutputNodes: Set<SubgraphOutputNode>
  unknown: Set<Positionable>
}

export function splitPositionables(
  items: Iterable<Positionable>,
): FilteredItems {
  const nodes = new Set<LGraphNode>()
  const reroutes = new Set<Reroute>()
  const groups = new Set<LGraphGroup>()
  const subgraphInputNodes = new Set<SubgraphInputNode>()
  const subgraphOutputNodes = new Set<SubgraphOutputNode>()

  const unknown = new Set<Positionable>()

  for (const item of items) {
    switch (true) {
      case item instanceof LGraphNode:
        nodes.add(item)
        break
      case item instanceof LGraphGroup:
        groups.add(item)
        break
      case item instanceof Reroute:
        reroutes.add(item)
        break
      case item instanceof SubgraphInputNode:
        subgraphInputNodes.add(item)
        break
      case item instanceof SubgraphOutputNode:
        subgraphOutputNodes.add(item)
        break
      default:
        unknown.add(item)
        break
    }
  }

  return {
    nodes,
    reroutes,
    groups,
    subgraphInputNodes,
    subgraphOutputNodes,
    unknown,
  }
}

interface BoundaryLinks {
  boundaryLinks: LLink[]
  boundaryFloatingLinks: LLink[]
  internalLinks: LLink[]
  boundaryInputLinks: LLink[]
  boundaryOutputLinks: LLink[]
}

export function getBoundaryLinks(
  graph: LGraph,
  items: Set<Positionable>,
): BoundaryLinks {
  const internalLinks: LLink[] = []
  const boundaryLinks: LLink[] = []
  const boundaryInputLinks: LLink[] = []
  const boundaryOutputLinks: LLink[] = []
  const boundaryFloatingLinks: LLink[] = []
  const visited = new WeakSet<Positionable>()

  for (const item of items) {
    if (visited.has(item)) continue
    visited.add(item)

    if (item instanceof LGraphNode) {
      const node = item

      for (const [inputIndex] of node.inputs.entries()) {
        addBoundaryCrossingFloatingLinks(
          slotFloatingLinks(graph, 'input', node.id, inputIndex),
        )

        const linkId = inputLinkId(graph, node.id, inputIndex)
        if (linkId === undefined) continue

        const resolved = LLink.resolve(linkId, graph)
        if (!resolved) {
          console.warn(`Failed to resolve link ID [${linkId}]`)
          continue
        }

        const { link, outputNode } = resolved
        if (outputNode) {
          if (!items.has(outputNode)) {
            boundaryInputLinks.push(link)
          } else {
            internalLinks.push(link)
          }
        } else if (link.origin_id === SUBGRAPH_INPUT_ID) {
          boundaryInputLinks.push(link)
        }
      }

      for (const [outputIndex] of node.outputs.entries()) {
        addBoundaryCrossingFloatingLinks(
          slotFloatingLinks(graph, 'output', node.id, outputIndex),
        )

        const linkIds = outputLinkIds(graph, node.id, outputIndex)
        if (!linkIds.length) continue

        const many = LLink.resolveMany(linkIds, graph)
        for (const { link, inputNode } of many) {
          if (
            link.target_id === SUBGRAPH_OUTPUT_ID ||
            (inputNode && !items.has(inputNode))
          ) {
            boundaryOutputLinks.push(link)
          }
        }
      }
    } else if (item instanceof Reroute) {
      const reroute = item

      const results = LLink.resolveMany(reroute.linkIds, graph)
      for (const { link } of results) {
        const reroutes = LLink.getReroutes(graph, link)
        const reroutesOutside = reroutes.filter(
          (reroute) => !items.has(reroute),
        )

        const { inputNode, outputNode } = link.resolve(graph)

        if (
          reroutesOutside.length ||
          (inputNode && !items.has(inputNode)) ||
          (outputNode && !items.has(outputNode))
        ) {
          boundaryLinks.push(link)
        }
      }
    }
  }

  return {
    boundaryLinks,
    boundaryFloatingLinks,
    internalLinks,
    boundaryInputLinks,
    boundaryOutputLinks,
  }

  function addBoundaryCrossingFloatingLinks(floatingLinks: LLink[]): void {
    for (const link of floatingLinks) {
      const crossesBoundary = LLink.getReroutes(graph, link).some(
        (reroute) => !items.has(reroute),
      )

      if (crossesBoundary) boundaryFloatingLinks.push(link)
    }
  }
}

export function multiClone(nodes: Iterable<LGraphNode>): ISerialisedNode[] {
  return Array.from(nodes, (node) => structuredClone(node.serialize()))
}

export function isSlotInRange(slot: number, slotCount: number): boolean {
  return Number.isInteger(slot) && slot >= 0 && slot < slotCount
}

export function isUnresolvableSubgraphLink(
  subgraph: Subgraph,
  link: LLink,
): boolean {
  const originOk =
    link.origin_id === UNASSIGNED_NODE_ID ||
    (link.origin_id === SUBGRAPH_INPUT_ID
      ? isSlotInRange(link.origin_slot, subgraph.inputs.length)
      : subgraph.getNodeById(link.origin_id)?.outputs[link.origin_slot] !==
        undefined)
  const targetOk =
    link.target_id === UNASSIGNED_NODE_ID ||
    (link.target_id === SUBGRAPH_OUTPUT_ID
      ? isSlotInRange(link.target_slot, subgraph.outputs.length)
      : subgraph.getNodeById(link.target_id)?.inputs[link.target_slot] !==
        undefined)
  return !originOk || !targetOk
}

export function findUnresolvableSubgraphLink(
  subgraphNode: SubgraphNode,
): LLink | undefined {
  const { subgraph } = subgraphNode

  for (const link of subgraph.links.values()) {
    if (isUnresolvableSubgraphLink(subgraph, link)) return link
  }
}

function ownGroupForCorruptConnection(): object {
  return {}
}

export function groupResolvedByOutput(
  resolvedConnections: ResolvedConnection[],
): Map<SubgraphIO | INodeOutputSlot | object, ResolvedConnection[]> {
  const groupedByOutput: ReturnType<typeof groupResolvedByOutput> = new Map()

  for (const resolved of resolvedConnections) {
    const groupBy =
      resolved.subgraphInput ??
      resolved.output ??
      ownGroupForCorruptConnection()
    const group = groupedByOutput.get(groupBy)
    if (group) {
      group.push(resolved)
    } else {
      groupedByOutput.set(groupBy, [resolved])
    }
  }

  return groupedByOutput
}
function mapReroutes(
  link: SerialisableLLink,
  reroutes: Map<RerouteId, Reroute>,
) {
  let child: SerialisableLLink | Reroute = link
  let nextReroute =
    child.parentId === undefined
      ? undefined
      : reroutes.get(toRerouteId(child.parentId))

  while (child.parentId !== undefined && nextReroute) {
    child = nextReroute
    nextReroute =
      child.parentId === undefined
        ? undefined
        : reroutes.get(toRerouteId(child.parentId))
  }

  const lastId = child.parentId
  child.parentId = undefined
  return lastId
}

export function mapSubgraphInputsAndLinks(
  resolvedInputLinks: ResolvedConnection[],
  links: SerialisableLLink[],
  reroutes: Map<RerouteId, Reroute>,
): SubgraphIO[] {
  const groupedByOutput = groupResolvedByOutput(resolvedInputLinks)

  const inputs: SubgraphIO[] = []

  for (const [, connections] of groupedByOutput) {
    const inputLinks: SerialisableLLink[] = []

    for (const resolved of connections) {
      const { link, input } = resolved
      if (!input) continue

      const linkData = link.asSerialisable()
      const parentId = mapReroutes(link, reroutes)
      link.parentId = parentId === undefined ? undefined : toRerouteId(parentId)
      linkData.origin_id = SUBGRAPH_INPUT_ID
      linkData.origin_slot = inputs.length

      links.push(linkData)
      inputLinks.push(linkData)
    }

    const { input } = connections[0]
    if (!input) continue

    const {
      color_off,
      color_on,
      dir,
      hasErrors,
      label,
      localized_name,
      name,
      shape,
      type,
    } = input
    const uniqueName = nextUniqueName(
      name,
      inputs.map((input) => input.name),
    )
    const uniqueLocalizedName = localized_name
      ? nextUniqueName(
          localized_name,
          inputs.map((input) => input.localized_name ?? ''),
        )
      : undefined

    const inputData: SubgraphIO = {
      id: createUuidv4(),
      type: String(type),
      linkIds: inputLinks.map((link) => link.id),
      name: uniqueName,
      color_off,
      color_on,
      dir,
      label,
      localized_name: uniqueLocalizedName,
      hasErrors,
      shape,
    }

    inputs.push(inputData)
  }

  return inputs
}

export function mapSubgraphOutputsAndLinks(
  resolvedOutputLinks: ResolvedConnection[],
  links: SerialisableLLink[],
  reroutes: Map<RerouteId, Reroute>,
): SubgraphIO[] {
  const groupedByOutput = groupResolvedByOutput(resolvedOutputLinks)

  const outputs: SubgraphIO[] = []

  for (const [, connections] of groupedByOutput) {
    const outputLinks: SerialisableLLink[] = []

    for (const resolved of connections) {
      const { link, output } = resolved
      if (!output) continue

      const linkData = link.asSerialisable()
      linkData.parentId = mapReroutes(link, reroutes)
      linkData.target_id = SUBGRAPH_OUTPUT_ID
      linkData.target_slot = outputs.length

      links.push(linkData)
      outputLinks.push(linkData)
    }

    const { output } = connections[0]
    if (!output) continue

    const {
      color_off,
      color_on,
      dir,
      hasErrors,
      label,
      localized_name,
      name,
      shape,
      type,
    } = output
    const uniqueName = nextUniqueName(
      name,
      outputs.map((output) => output.name),
    )
    const uniqueLocalizedName = localized_name
      ? nextUniqueName(
          localized_name,
          outputs.map((output) => output.localized_name ?? ''),
        )
      : undefined

    const outputData = {
      id: createUuidv4(),
      type: String(type),
      linkIds: outputLinks.map((link) => link.id),
      name: uniqueName,
      color_off,
      color_on,
      dir,
      label,
      localized_name: uniqueLocalizedName,
      hasErrors,
      shape,
    } satisfies SubgraphIO

    outputs.push(structuredClone(outputData))
  }
  return outputs
}

export function getDirectSubgraphIds(graph: GraphOrSubgraph): Set<SubgraphId> {
  const subgraphIds = new Set<SubgraphId>()

  for (const node of graph._nodes) {
    if (node.isSubgraphNode()) {
      subgraphIds.add(node.type)
    }
  }

  return subgraphIds
}

export function findUsedSubgraphIds(
  rootGraph: GraphOrSubgraph,
  subgraphRegistry: Map<SubgraphId, GraphOrSubgraph>,
): Set<SubgraphId> {
  const usedSubgraphIds = new Set<SubgraphId>()
  const toVisit: GraphOrSubgraph[] = [rootGraph]

  while (toVisit.length > 0) {
    const graph = toVisit.shift()!
    const directIds = getDirectSubgraphIds(graph)

    for (const id of directIds) {
      if (!usedSubgraphIds.has(id)) {
        usedSubgraphIds.add(id)
        const subgraph = subgraphRegistry.get(id)
        if (subgraph) {
          toVisit.push(subgraph)
        }
      }
    }
  }

  return usedSubgraphIds
}

function findLiveSubgraphIds(
  rootGraph: LGraph,
  removedNode: SubgraphNode,
): Set<SubgraphId> {
  const liveIds = new Set<SubgraphId>()
  const toVisit: GraphOrSubgraph[] = [rootGraph]

  while (toVisit.length > 0) {
    const graph = toVisit.shift()!
    for (const node of graph._nodes) {
      if (node === removedNode || !node.isSubgraphNode()) continue
      if (liveIds.has(node.subgraph.id)) continue
      liveIds.add(node.subgraph.id)
      toVisit.push(node.subgraph)
    }
  }

  return liveIds
}

function collectSubgraphsPostOrder(
  subgraph: Subgraph,
  visitedIds: Set<SubgraphId>,
  result: Subgraph[],
): void {
  if (visitedIds.has(subgraph.id)) return
  visitedIds.add(subgraph.id)

  for (const node of subgraph._nodes) {
    if (node.isSubgraphNode()) {
      collectSubgraphsPostOrder(node.subgraph, visitedIds, result)
    }
  }

  result.push(subgraph)
}

export function findReleasableSubgraphs(
  rootGraph: LGraph,
  removedNode: SubgraphNode,
): Subgraph[] {
  const liveIds = findLiveSubgraphIds(rootGraph, removedNode)
  const removedSubtree: Subgraph[] = []
  collectSubgraphsPostOrder(removedNode.subgraph, new Set(), removedSubtree)
  return removedSubtree.filter((subgraph) => !liveIds.has(subgraph.id))
}

export function findOrphanedSubgraphs(
  rootGraph: LGraph,
  removedNodes: Iterable<LGraphNode>,
): Subgraph[] {
  const orphaned = new Map<SubgraphId, Subgraph>()
  for (const node of removedNodes) {
    if (!node.isSubgraphNode()) continue
    for (const subgraph of findReleasableSubgraphs(rootGraph, node))
      orphaned.set(subgraph.id, subgraph)
  }
  return [...orphaned.values()]
}

function reorderInPlace(arr: unknown[], indices: readonly number[]): void {
  arr.splice(0, arr.length, ...indices.flatMap((i) => arr[i] ?? []))
}

function* indexedLinks<S>(
  slots: readonly S[],
  resolve: (slot: S) => Iterable<LLink | undefined>,
): Generator<readonly [number, LLink]> {
  for (const [index, slot] of slots.entries()) {
    for (const link of resolve(slot)) {
      if (link) yield [index, link] as const
    }
  }
}

function isPermutation(indices: readonly number[], length: number): boolean {
  return (
    indices.length === length &&
    new Set(indices).size === length &&
    indices.every((i) => Number.isInteger(i) && i >= 0 && i < length)
  )
}

function hasWidgets(input: SubgraphInput): boolean {
  return input.getConnectedWidgets().length > 0
}

function widgetlessFirst(
  subgraph: Subgraph,
  indices: readonly number[],
): number[] {
  const [withWidgets, widgetless] = partition(indices, (index) =>
    hasWidgets(subgraph.inputs[index]),
  )
  return [...widgetless, ...withWidgets]
}

export function reorderSubgraphInputs(
  subgraph: Subgraph,
  orderedIndices: readonly number[],
): boolean {
  const n = subgraph.inputs.length
  if (!isPermutation(orderedIndices, n)) {
    console.error(
      `reorderSubgraphInputs: orderedIndices must be a permutation of 0..${n - 1}`,
      orderedIndices,
    )
    return false
  }

  const oldOrder = subgraph.inputs.map((i) => i.id)
  reorderInPlace(subgraph.inputs, widgetlessFirst(subgraph, orderedIndices))

  function* innerLinks(input: SubgraphInput): Generator<LLink | undefined> {
    for (const id of input.linkIds) yield subgraph.getLink(id)
  }
  for (const [slot, link] of indexedLinks(subgraph.inputs, innerLinks)) {
    link.origin_slot = slot
  }

  const newOrder = subgraph.inputs.map((i) => i.id)
  if (!isEqual(oldOrder, newOrder)) {
    subgraph.events.dispatch('inputs-reordered', {
      subgraph,
      oldOrder,
      newOrder,
    })
  }
  return true
}

export function sortWidgetlessInputsFirst(subgraph: Subgraph): void {
  reorderSubgraphInputs(subgraph, [...subgraph.inputs.keys()])
}

export function sortInputsWhenRelinked(input: SubgraphInput): void {
  const { subgraph } = input.parent
  const controller = new AbortController()
  const { signal } = controller
  const sort = () => sortWidgetlessInputsFirst(subgraph)
  input.events.addEventListener(
    'input-connected',
    (event) => {
      const widgets = input.getConnectedWidgets()
      const linkGaveFirstWidget =
        widgets.length === 1 && widgets[0] === event.detail.widget
      if (!linkGaveFirstWidget) return sort()
      const at = subgraph.inputs.indexOf(input)
      reorderSubgraphInputs(subgraph, [
        ...[...subgraph.inputs.keys()].filter((index) => index !== at),
        at,
      ])
    },
    { signal },
  )
  input.events.addEventListener('input-disconnected', sort, { signal })
  subgraph.events.addEventListener(
    'removing-input',
    (event) => {
      if (event.detail.input === input) controller.abort()
    },
    { signal },
  )
}

export function reorderSubgraphOutputs(
  subgraph: Subgraph,
  orderedIndices: readonly number[],
): boolean {
  const n = subgraph.outputs.length
  if (!isPermutation(orderedIndices, n)) {
    console.error(
      `reorderSubgraphOutputs: orderedIndices must be a permutation of 0..${n - 1}`,
      orderedIndices,
    )
    return false
  }

  function* innerLinks(output: SubgraphOutput): Generator<LLink | undefined> {
    for (const id of output.linkIds) yield subgraph.getLink(id)
  }
  const ordered = orderedIndices.map((i) => subgraph.outputs[i])
  const updates = [...indexedLinks(ordered, innerLinks)].map(
    ([slot, link]) => ({ link, patch: { targetSlot: slot } }),
  )
  if (!updateLinkEndpoints(subgraph, updates)) return false

  const oldOrder = subgraph.outputs.map((o) => o.id)
  reorderInPlace(subgraph.outputs, orderedIndices)
  const newOrder = subgraph.outputs.map((o) => o.id)
  if (!isEqual(oldOrder, newOrder)) {
    subgraph.events.dispatch('outputs-reordered', {
      subgraph,
      oldOrder,
      newOrder,
    })
  }
  return true
}

export { isSubgraphInput, isSubgraphOutput } from './subgraphTypeGuards'
