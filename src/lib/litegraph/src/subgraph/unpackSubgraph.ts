import { isEqual } from 'es-toolkit'

import { nearestClearOffset } from '@comfyorg/graph-model/arrange/clearArea'
import type {
  LGraph,
  LGraphGroup,
  Reroute,
  SubgraphNode,
} from '@comfyorg/graph-model/entityRegistry'
import type { UUID } from '@/utils/uuid'
import { createUuidv4 } from '@/utils/uuid'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

import type {
  Bounds,
  HasBoundingRect,
  PointTuple as Point,
  ReadOnlyRect,
  SizeTuple as Size,
} from '@comfyorg/shared-frontend-utils/geometry'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'

import { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { LiteGraph } from '@/lib/litegraph/src/litegraphInstance'
import { createBounds } from '@/lib/litegraph/src/measure'
import { nodeBox, positionableBox } from '@/lib/litegraph/src/utils/arrange'
import type { ISerialisedNode } from '@comfyorg/graph-model/serialisation'

import { isSubgraph } from './subgraphTypeGuards'

const UNPACKED_CONTENT_GUTTER = 40

export type UnpackedTargetInput =
  | {
      kind: 'input'
      input: INodeInputSlot
      subgraphInputId?: UUID
    }
  | {
      kind: 'subgraph'
      id: UUID
    }
  | { kind: 'name'; name: string }
  | { kind: 'unresolved' }

function inputSlotMarker(
  input: Pick<INodeInputSlot, 'name' | 'type'>,
  markerProperty: string,
) {
  const marker: unknown = Object.getOwnPropertyDescriptor(
    input,
    markerProperty,
  )?.value
  return typeof marker === 'number' ? marker : undefined
}

function recoveredInputSlotMarker(
  input: Pick<INodeInputSlot, 'name' | 'type'>,
  index: number,
  sourceInputs: Pick<INodeInputSlot, 'name' | 'type'>[],
  markerProperty: string,
  claimed: Set<number>,
) {
  const candidates = sourceInputs
    .map((source, sourceIndex) => ({ source, sourceIndex }))
    .filter(
      ({ source }) => source.name === input.name && source.type === input.type,
    )
    .filter(({ source }) => {
      const marker = inputSlotMarker(source, markerProperty)
      return marker !== undefined && !claimed.has(marker)
    })
  const match =
    candidates.length === 1
      ? candidates[0]
      : candidates.find(({ sourceIndex }) => sourceIndex === index)
  return match ? inputSlotMarker(match.source, markerProperty) : undefined
}

function inputSlotMarkers(
  inputs: Pick<INodeInputSlot, 'name' | 'type'>[],
  sourceInputs: Pick<INodeInputSlot, 'name' | 'type'>[],
  markerProperty: string,
) {
  const markers = new Map<number, number>()
  const claimed = new Set<number>()

  for (const [index, input] of inputs.entries()) {
    const marker = inputSlotMarker(input, markerProperty)
    if (marker === undefined) continue
    markers.set(index, marker)
    claimed.add(marker)
  }

  for (const [index, input] of inputs.entries()) {
    if (markers.has(index)) continue
    const marker = recoveredInputSlotMarker(
      input,
      index,
      sourceInputs,
      markerProperty,
      claimed,
    )
    if (marker === undefined) continue
    markers.set(index, marker)
    claimed.add(marker)
  }

  return markers
}

function markInputSlots(
  inputs: ISerialisedNode['inputs'],
  markerProperty: string,
): void {
  for (const [index, input] of (inputs ?? []).entries()) {
    Object.defineProperty(input, markerProperty, {
      value: index,
      enumerable: true,
    })
  }
}

function cloneNodeForUnpack(
  node: LGraphNode,
  markerProperty: string,
): ISerialisedNode {
  const nodeInfo = structuredClone(node.serialize())
  markInputSlots(nodeInfo.inputs, markerProperty)

  const clonedNode = LiteGraph.createNode(node.type, undefined, {
    targetGraph: node.graph ?? undefined,
  })
  if (!clonedNode) {
    console.warn('Failed to create node', node.type)
    return nodeInfo
  }

  clonedNode.configure(nodeInfo)
  const serializedNode = clonedNode.serialize()
  const markers = inputSlotMarkers(
    clonedNode.inputs,
    nodeInfo.inputs ?? [],
    markerProperty,
  )
  for (const [index, marker] of markers) {
    const input = serializedNode.inputs?.[index]
    if (!input) continue
    Object.defineProperty(input, markerProperty, {
      value: marker,
      enumerable: true,
    })
  }
  return serializedNode
}

function cloneNodesForUnpack(
  nodes: Iterable<LGraphNode>,
  markerProperty: string,
): ISerialisedNode[] {
  const clonedNodes: ISerialisedNode[] = []
  for (const node of nodes) {
    clonedNodes.push(cloneNodeForUnpack(node, markerProperty))
  }
  return clonedNodes
}

function createNodeForUnpack(nodeInfo: ISerialisedNode, graph: LGraph) {
  const node = LiteGraph.createNode(nodeInfo.type, nodeInfo.title, {
    targetGraph: graph,
  })
  if (node) return node
  console.warn(
    `Cannot unpack node of type "${nodeInfo.type}" - node creation failed. Creating placeholder node.`,
  )
  const placeholder = new LGraphNode(
    nodeInfo.title || nodeInfo.type || 'Missing Node',
    nodeInfo.type,
  )
  placeholder.last_serialization = nodeInfo
  placeholder.has_errors = true
  return placeholder
}

export function findUnavailableSubgraphNodeType(
  nodes: Iterable<LGraphNode>,
): string | undefined {
  for (const node of nodes) {
    if (!Object.hasOwn(LiteGraph.registered_node_types, node.type)) {
      return node.type
    }
  }
}

function stripSerializedLinks(nodeInfo: ISerialisedNode) {
  for (const input of nodeInfo.inputs ?? []) input.link = null
  for (const output of nodeInfo.outputs ?? []) output.links = []
}

function configuredInputSlots(
  node: LGraphNode,
  nodeInfo: ISerialisedNode,
  markerProperty: string,
) {
  const configuredSlots = new Map<number, INodeInputSlot>()
  const markers = inputSlotMarkers(
    node.inputs,
    nodeInfo.inputs ?? [],
    markerProperty,
  )
  for (const [index, input] of node.inputs.entries()) {
    Reflect.deleteProperty(input, markerProperty)
    const marker = markers.get(index)
    if (marker !== undefined) configuredSlots.set(marker, input)
  }
  for (const input of nodeInfo.inputs ?? []) {
    Reflect.deleteProperty(input, markerProperty)
  }
  return configuredSlots
}

function holdsCenterOf(container: Bounds, box: Bounds): boolean {
  const centerX = box.x + box.width / 2
  const centerY = box.y + box.height / 2
  return (
    centerX >= container.x &&
    centerX < container.x + container.width &&
    centerY >= container.y &&
    centerY < container.y + container.height
  )
}

/** The groups holding the subgraph node's center; its unpacked contents may stay inside them. */
export function groupsFraming(
  graph: LGraph,
  subgraphNode: SubgraphNode,
): LGraphGroup[] {
  const host = nodeBox(subgraphNode)
  return graph.groups.filter((group) =>
    holdsCenterOf(positionableBox(group), host),
  )
}

/** The translation that centers the subgraph's contents on its node. */
export function unpackedContentOffset(subgraphNode: SubgraphNode): Point {
  const { nodes, reroutes, groups } = subgraphNode.subgraph
  const hull = createBounds(
    [...nodes, ...reroutes.values(), ...groups].map(
      ({ pos, size }: { pos: Point; size?: Size }): HasBoundingRect => ({
        boundingRect: [pos[0], pos[1], size?.[0] ?? 0, size?.[1] ?? 0],
      }),
    ),
    0,
  )
  if (!hull) return [0, 0]

  const [x, y, width, height] = hull
  return [
    subgraphNode.pos[0] + (subgraphNode.size[0] - width) / 2 - x,
    subgraphNode.pos[1] + (subgraphNode.size[1] - height) / 2 - y,
  ]
}

type UnpackedItem = LGraphNode | LGraphGroup | Reroute

interface UnpackedContents {
  graph: LGraph
  items: readonly UnpackedItem[]
  frames: readonly LGraphGroup[]
}

function toBounds([x, y, width, height]: ReadOnlyRect): Bounds {
  return { x, y, width, height }
}

function clearOffsetFrom(
  { graph, items, frames }: UnpackedContents,
  [movedX, movedY]: Point,
): Point {
  const ctx = graph.list_of_graphcanvas?.[0]?.ctx
  for (const node of graph.nodes) node.updateArea(ctx)
  const hull = createBounds(items, 0)
  if (!hull) return [0, 0]

  const kept = new Set<unknown>([...items, ...frames])
  const surroundings = [
    ...graph.nodes,
    ...graph.groups,
    ...(isSubgraph(graph) ? [graph.inputNode, graph.outputNode] : []),
  ].filter((item) => !kept.has(item))
  const [x, y, width, height] = hull
  const clear = nearestClearOffset(
    [{ x: x - movedX, y: y - movedY, width, height }],
    surroundings.map(({ boundingRect }) => toBounds(boundingRect)),
    UNPACKED_CONTENT_GUTTER,
  )
  return [clear.x, clear.y]
}

function moveClear(contents: UnpackedContents, moved: Point): Point {
  const clear = clearOffsetFrom(contents, moved)
  const deltaX = clear[0] - moved[0]
  const deltaY = clear[1] - moved[1]
  if (deltaX === 0 && deltaY === 0) return clear
  for (const item of contents.items) {
    item.pos = [item.pos[0] + deltaX, item.pos[1] + deltaY]
  }
  return clear
}

function positionsOf(items: readonly UnpackedItem[]): Point[] {
  return items.map(({ pos }) => [pos[0], pos[1]])
}

/**
 * Runs `correct` once every listed node has mounted at its rendered size.
 * `correct` returns whether it moved the contents.
 */
export type OnceUnpackedNodesMounted = (
  graph: LGraph,
  nodeIds: readonly NodeId[],
  correct: () => boolean,
) => void

/**
 * Moves unpacked contents, as one block, clear of the rest of the graph.
 * Hands `onceMounted` a second pass that is skipped once the contents move.
 */
export function settleUnpackedContents(
  contents: UnpackedContents,
  onceMounted?: OnceUnpackedNodesMounted,
): void {
  const moved = moveClear(contents, [0, 0])
  if (!onceMounted || !LiteGraph.vueNodesMode) return
  const nodeIds = contents.items
    .filter((item) => item instanceof LGraphNode)
    .map((node) => node.id)
  if (nodeIds.length === 0) return
  const placed = positionsOf(contents.items)
  onceMounted(contents.graph, nodeIds, () => {
    if (!isEqual(positionsOf(contents.items), placed)) return false
    const corrected = moveClear(contents, moved)
    return corrected[0] !== moved[0] || corrected[1] !== moved[1]
  })
}

export function materializeSubgraphNodes({
  graph,
  nodes,
  offset,
}: {
  graph: LGraph
  nodes: Iterable<LGraphNode>
  offset: Point
}) {
  const inputSlotMarker = `__unpackInputSlot_${createUuidv4()}`
  const nodeInfos = cloneNodesForUnpack(nodes, inputSlotMarker)
  const nodeIdMap = new Map<NodeId, NodeId>()
  const inputSlots = new Map<NodeId, Map<number, INodeInputSlot>>()
  const materializedNodes: LGraphNode[] = []

  for (const nodeInfo of nodeInfos) {
    const node = createNodeForUnpack(nodeInfo, graph)
    const oldNodeId = toNodeId(nodeInfo.id)

    // Strip links before configure so callbacks cannot resolve subgraph link
    // IDs against unrelated links in the parent graph.
    stripSerializedLinks(nodeInfo)

    // `node.id` starts UNASSIGNED (as freshly constructed), so this `add`
    // takes `LGraph.add`'s own unassigned-id path — the same graph-aware
    // disjoint-mode selection a directly-added node gets — instead of this
    // call preassigning a plain sequential id itself and only observing it
    // into `graph.add`. Preassigning would both bypass that selection (so
    // unpacking into a doc-bound root could mint inside the agent's
    // reserved range) and, for a disjoint mint, spuriously advance
    // `graph.state.lastNodeId` to the minted value through the
    // already-assigned-id `observe` path `graph.add` falls back to —
    // something a fresh disjoint mint must never do (see `LGraph.test.ts`'s
    // "never advancing lastNodeId" case).
    graph.add(node, true)
    const newNodeId = node.id
    nodeIdMap.set(oldNodeId, newNodeId)
    nodeInfo.id = newNodeId

    node.configure(nodeInfo)

    inputSlots.set(
      newNodeId,
      configuredInputSlots(node, nodeInfo, inputSlotMarker),
    )

    node.setPos(node.pos[0] + offset[0], node.pos[1] + offset[1])
    materializedNodes.push(node)
  }

  return { nodeIdMap, inputSlots, materializedNodes }
}

export function captureUnpackedTargetInput(
  targetNode: LGraphNode | null | undefined,
  targetSlotIndex: number,
  input: INodeInputSlot | null = targetNode?.inputs[targetSlotIndex] ?? null,
): UnpackedTargetInput | undefined {
  const targetSlot = targetNode?.inputs[targetSlotIndex]
  if (!targetNode || !targetSlot) return

  const id = targetNode.isSubgraphNode()
    ? targetNode.inputs[targetSlotIndex]?._subgraphSlot?.id
    : undefined
  if (input) return { kind: 'input', input, subgraphInputId: id }
  if (id) return { kind: 'subgraph', id }
  const { name } = targetSlot
  const sameName = targetNode.inputs.filter((slot) => slot.name === name)
  return sameName.length === 1 ? { kind: 'name', name } : { kind: 'unresolved' }
}

export function resolveUnpackedTargetInput(
  targetNode: LGraphNode,
  targetInput: UnpackedTargetInput | undefined,
  fallbackSlot: number,
) {
  if (!targetInput) return fallbackSlot
  if (targetInput.kind === 'unresolved') return -1
  if (targetInput.kind === 'name') {
    return targetNode.inputs.findIndex(
      (input) => input.name === targetInput.name,
    )
  }
  if (targetInput.kind === 'input') {
    const index = targetNode.inputs.indexOf(targetInput.input)
    if (index !== -1) return index
    if (!targetInput.subgraphInputId) return -1
  }
  const id =
    targetInput.kind === 'subgraph'
      ? targetInput.id
      : targetInput.subgraphInputId
  return targetNode.isSubgraphNode()
    ? targetNode.inputs.findIndex((input) => input._subgraphSlot?.id === id)
    : -1
}
