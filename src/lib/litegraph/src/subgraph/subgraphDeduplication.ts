import { toGroupId } from '@comfyorg/graph-model/groupId'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId, SerializedNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeProperty } from '@comfyorg/graph-model/nodeProperty'
import { toRerouteId } from '@comfyorg/graph-model/rerouteId'
import type {
  ExportedSubgraph,
  ExposedWidget,
  ISerialisedNode,
  SerialisableLLink,
} from '@comfyorg/graph-model/serialisation'

import {
  mintGroupId,
  mintLinkId,
  mintNodeId,
  mintRerouteId,
  observeGroupId,
  observeLinkId,
  observeNodeId,
  observeRerouteId,
} from '@/lib/litegraph/src/idAllocation'
import type { LGraphState } from '@/lib/litegraph/src/idAllocation'
import {
  normalizeConfiguredLink,
  normalizeConfiguredTopology,
  remapLinkReferences,
} from '@/lib/litegraph/src/linkDeduplication'
import { isUuidShapedSubgraphId } from '@/schemas/subgraphIdSchema'
import { createUuidv4 } from '@/utils/uuid'

const loadRemaps = new WeakMap<
  ExportedSubgraph,
  ReadonlyMap<NodeId, SerializedNodeId>
>()

export function loadedNodeIds(definition: ExportedSubgraph) {
  return loadRemaps.get(definition)
}

interface DeduplicationResult<
  Subgraph extends { id: string; nodes?: { type: string }[] } =
    ExportedSubgraph,
  Node extends { type: string } = ISerialisedNode,
> {
  subgraphs: Subgraph[]
  rootNodes: Node[] | undefined
}

interface SubgraphNormalizationReservations {
  nodeIds: Set<NodeId>
  groupIds: Set<number>
  linkIds: Set<number>
  rerouteIds: Set<number>
}

export function normalizeSubgraphDefinitions(
  subgraphs: ExportedSubgraph[],
  reservations: SubgraphNormalizationReservations,
  state: LGraphState,
  rootNodes?: ISerialisedNode[],
): DeduplicationResult {
  const normalizedIds = normalizeSubgraphDefinitionIds(subgraphs, rootNodes)
  const clonedSubgraphs =
    firstById(normalizedIds.subgraphs, (subgraph) => subgraph.id, 'subgraph') ??
    []
  const clonedRootNodes = normalizedIds.rootNodes

  for (const [index, subgraph] of clonedSubgraphs.entries()) {
    subgraph.links = subgraph.links?.map(normalizeConfiguredLink)
    dropSameOwnerDuplicates(subgraph)
    clonedSubgraphs[index] = normalizeConfiguredTopology(subgraph)
  }

  deduplicateClonedSubgraphNodeIds(
    clonedSubgraphs,
    reservations.nodeIds,
    state,
    clonedRootNodes,
  )
  deduplicateSubgraphGroupIds(clonedSubgraphs, reservations.groupIds, state)
  deduplicateSubgraphLinkIds(clonedSubgraphs, reservations.linkIds, state)
  deduplicateSubgraphRerouteIds(clonedSubgraphs, reservations.rerouteIds, state)

  return { subgraphs: clonedSubgraphs, rootNodes: clonedRootNodes }
}

interface NestedSubgraphDefinitions<Subgraph> {
  definitions?: { subgraphs?: Subgraph[] }
}

/**
 * Flattens every subgraph definition reachable from `subgraphs` into one
 * array, descending into each definition's own nested
 * `definitions.subgraphs` (a subgraph-within-subgraph definition) at any
 * depth. Each definition's own nested list is cleared once its contents are
 * hoisted, since callers operate on the returned flat list.
 */
function flattenSubgraphDefinitions<
  Subgraph extends NestedSubgraphDefinitions<Subgraph>,
>(subgraphs: Subgraph[]): Subgraph[] {
  const flattened: Subgraph[] = []
  for (const subgraph of subgraphs) {
    flattened.push(subgraph)
    const nested = subgraph.definitions?.subgraphs
    if (nested?.length) {
      flattened.push(...flattenSubgraphDefinitions(nested))
      subgraph.definitions!.subgraphs = undefined
    }
  }
  return flattened
}

export function normalizeSubgraphDefinitionIds<
  Subgraph extends NestedSubgraphDefinitions<Subgraph> & {
    id: string
    nodes?: { type: string }[]
  },
  Node extends { type: string },
>(
  subgraphs: Subgraph[],
  rootNodes?: Node[],
): DeduplicationResult<Subgraph, Node> {
  const clonedSubgraphs = flattenSubgraphDefinitions(structuredClone(subgraphs))
  const clonedRootNodes = rootNodes ? structuredClone(rootNodes) : undefined
  const ids = new Set(clonedSubgraphs.map(({ id }) => id))
  const remapped = new Map<string, string>()

  for (const subgraph of clonedSubgraphs) {
    if (isUuidShapedSubgraphId(subgraph.id)) continue
    let id = remapped.get(subgraph.id)
    if (!id) {
      do id = createUuidv4()
      while (ids.has(id))
      remapped.set(subgraph.id, id)
      ids.add(id)
      console.warn(
        `LiteGraph: replaced legacy subgraph ID ${subgraph.id} with ${id}`,
      )
    }
    subgraph.id = id
  }

  for (const node of [
    ...(clonedRootNodes ?? []),
    ...clonedSubgraphs.flatMap(({ nodes }) => nodes ?? []),
  ]) {
    node.type = remapped.get(node.type) ?? node.type
  }

  return { subgraphs: clonedSubgraphs, rootNodes: clonedRootNodes }
}

function dropSameOwnerDuplicates(subgraph: ExportedSubgraph): void {
  subgraph.nodes = firstById(
    subgraph.nodes,
    (node) => toNodeId(node.id),
    'node',
  )
  subgraph.groups = firstById(subgraph.groups, (group) => group.id, 'group')

  const seenLinkIds = new Set<number>()
  subgraph.links = firstById(
    subgraph.links,
    (link) => link.id,
    'link',
    seenLinkIds,
  )
  subgraph.floatingLinks = firstById(
    subgraph.floatingLinks,
    (link) => link.id,
    'link',
    seenLinkIds,
  )
  subgraph.reroutes = firstById(
    subgraph.reroutes,
    (reroute) => reroute.id,
    'reroute',
  )
}

function firstById<T, Id>(
  items: T[] | undefined,
  idOf: (item: T) => Id,
  entity: 'subgraph' | 'node' | 'group' | 'link' | 'reroute',
  seen = new Set<Id>(),
): T[] | undefined {
  if (!items) return undefined
  return items.filter((item) => {
    const id = idOf(item)
    if (!seen.has(id)) {
      seen.add(id)
      return true
    }
    console.warn(
      `LiteGraph: duplicate ${entity} ID ${String(id)} in one subgraph; keeping first`,
    )
    return false
  })
}

/**
 * Dedupes node IDs across serialized subgraph definitions to prevent widget
 * store key collisions, and patches any root-level legacy proxyWidgets that
 * reference the remapped inner IDs. Returns deep clones; inputs are not
 * mutated. `state.lastNodeId` is advanced.
 *
 * `GraphCanvas.vue` also keys Vue node instances by bare `NodeId`, so
 * collisions could reuse a component across graph changes instead of
 * remounting it.
 */
export function deduplicateSubgraphNodeIds(
  subgraphs: ExportedSubgraph[],
  reservedNodeIds: Set<number>,
  state: LGraphState,
  rootNodes?: ISerialisedNode[],
): DeduplicationResult {
  const clonedSubgraphs = structuredClone(subgraphs)
  const clonedRootNodes = rootNodes ? structuredClone(rootNodes) : undefined

  deduplicateClonedSubgraphNodeIds(
    clonedSubgraphs,
    new Set([...reservedNodeIds].map(toNodeId)),
    state,
    clonedRootNodes,
  )

  return { subgraphs: clonedSubgraphs, rootNodes: clonedRootNodes }
}

function deduplicateClonedSubgraphNodeIds(
  clonedSubgraphs: ExportedSubgraph[],
  reservedNodeIdKeys: Set<NodeId>,
  state: LGraphState,
  clonedRootNodes?: ISerialisedNode[],
): void {
  const usedNodeIdKeys = new Set(reservedNodeIdKeys)
  const usedNodeIds = collectNumericNodeIds(reservedNodeIdKeys)
  for (const subgraph of clonedSubgraphs) {
    for (const node of subgraph.nodes ?? []) {
      const numericId = numericSerializedNodeId(node.id)
      if (numericId !== null) usedNodeIds.add(numericId)
    }
  }
  const subgraphIdSet = new Set(clonedSubgraphs.map((sg) => sg.id))
  const remapBySubgraph = new Map<string, Map<NodeId, SerializedNodeId>>()

  for (const subgraph of clonedSubgraphs) {
    const remappedIds = remapSubgraphNodeIds(
      subgraph,
      usedNodeIdKeys,
      usedNodeIds,
      state,
    )
    if (remappedIds.size === 0) continue
    loadRemaps.set(subgraph, remappedIds)
    remapBySubgraph.set(subgraph.id, remappedIds)
  }

  for (const subgraph of clonedSubgraphs) {
    patchSubgraphNodeReferences(
      subgraph.nodes ?? [],
      subgraphIdSet,
      remapBySubgraph,
    )
  }

  patchSubgraphNodeReferences(
    clonedRootNodes ?? [],
    subgraphIdSet,
    remapBySubgraph,
  )
}

function collectNumericNodeIds(ids: ReadonlySet<NodeId>): Set<number> {
  const numericIds = new Set<number>()
  for (const id of ids) {
    const numericId = numericSerializedNodeId(id)
    if (numericId !== null) numericIds.add(numericId)
  }
  return numericIds
}

function remapSubgraphNodeIds(
  subgraph: ExportedSubgraph,
  usedNodeIdKeys: Set<NodeId>,
  usedNodeIds: Set<number>,
  state: LGraphState,
): Map<NodeId, SerializedNodeId> {
  const remappedIds = remapNodeIds(
    subgraph.nodes ?? [],
    usedNodeIdKeys,
    usedNodeIds,
    state,
  )
  if (remappedIds.size === 0) return remappedIds
  patchSerializedLinks(
    [...(subgraph.links ?? []), ...(subgraph.floatingLinks ?? [])],
    remappedIds,
  )
  patchPromotedWidgets(subgraph.widgets ?? [], remappedIds)
  return remappedIds
}

/**
 * Remaps duplicate node IDs to unique values, updating `usedNodeIds`
 * and `state.lastNodeId` as new IDs are allocated.
 *
 * @returns A map of old ID → new ID for nodes that were remapped.
 */
function remapNodeIds(
  nodes: ISerialisedNode[],
  usedNodeIdKeys: Set<NodeId>,
  usedNodeIds: Set<number>,
  state: LGraphState,
): Map<NodeId, SerializedNodeId> {
  const remappedIds = new Map<NodeId, SerializedNodeId>()

  for (const node of nodes) {
    const id = node.id
    const key = toNodeId(id)
    const numericId = numericSerializedNodeId(id)

    if (usedNodeIdKeys.has(key)) {
      const newId = Number(mintNodeId(state, 'sequential', usedNodeIds))
      remappedIds.set(key, newId)
      node.id = newId
      usedNodeIds.add(newId)
      usedNodeIdKeys.add(toNodeId(newId))
      console.warn(
        `LiteGraph: duplicate subgraph node ID ${id} remapped to ${newId}`,
      )
    } else {
      usedNodeIdKeys.add(key)
      if (numericId !== null) {
        observeNodeId(state, toNodeId(numericId))
      }
    }
  }

  return remappedIds
}

/** Parses a serialized node ID as an integer, or `null` when non-numeric. */
function numericSerializedNodeId(id: SerializedNodeId): number | null {
  const key = toNodeId(id)
  const numericId = Number(key)
  return Number.isInteger(numericId) && String(numericId) === key
    ? numericId
    : null
}

/** Patches origin_id / target_id in serialized links. */
function patchSerializedLinks(
  links: SerialisableLLink[],
  remappedIds: Map<NodeId, SerializedNodeId>,
): void {
  for (const link of links) {
    const newOrigin = remappedIds.get(toNodeId(link.origin_id))
    if (newOrigin !== undefined) link.origin_id = newOrigin

    const newTarget = remappedIds.get(toNodeId(link.target_id))
    if (newTarget !== undefined) link.target_id = newTarget
  }
}

/** Patches promoted widget node references. */
function patchPromotedWidgets(
  widgets: ExposedWidget[],
  remappedIds: Map<NodeId, SerializedNodeId>,
): void {
  for (const widget of widgets) {
    const newId = remappedIds.get(toNodeId(widget.id))
    if (newId !== undefined) widget.id = newId
  }
}

export function deduplicateSubgraphLinkIds(
  subgraphs: ExportedSubgraph[],
  reservedLinkIds: Set<number>,
  state: LGraphState,
): void {
  const usedLinkIds = new Set(reservedLinkIds)
  for (const id of reservedLinkIds) observeLinkId(state, toLinkId(id))

  for (const subgraph of subgraphs) {
    const remapped = remapNumericIds(
      [...(subgraph.links ?? []), ...(subgraph.floatingLinks ?? [])],
      usedLinkIds,
      () => mintLinkId(state, usedLinkIds),
      (id) => observeLinkId(state, toLinkId(id)),
      'link',
    )
    if (remapped.size > 0) remapLinkReferences(subgraph, remapped)
  }
}

/**
 * Dedupes group IDs across serialized subgraph definitions. Groups have no
 * ID-based references to patch, but their layout-store keys share the root
 * graph scope and therefore require root-wide IDs.
 */
export function deduplicateSubgraphGroupIds(
  subgraphs: ExportedSubgraph[],
  reservedGroupIds: Set<number>,
  state: LGraphState,
): void {
  const usedGroupIds = new Set(reservedGroupIds)
  for (const id of reservedGroupIds) observeGroupId(state, toGroupId(id))

  for (const subgraph of subgraphs) {
    remapNumericIds(
      subgraph.groups ?? [],
      usedGroupIds,
      () => mintGroupId(state, usedGroupIds),
      (id) => observeGroupId(state, toGroupId(id)),
      'group',
    )
  }
}

/**
 * Dedupes reroute IDs across serialized subgraph definitions. Reroute IDs
 * must be unique within a root graph: the reroute store keys every reroute
 * in a root graph (its subgraphs' included) in one bucket, but subgraph
 * definitions from older frontends or external tools may number their
 * reroutes from scratch. Remaps colliding IDs in place and patches every
 * reference within the subgraph (`reroute.parentId`, `link.parentId`),
 * advancing `state.lastRerouteId`.
 */
export function deduplicateSubgraphRerouteIds(
  subgraphs: ExportedSubgraph[],
  reservedRerouteIds: Set<number>,
  state: LGraphState,
): void {
  const usedRerouteIds = new Set(reservedRerouteIds)
  for (const id of reservedRerouteIds) observeRerouteId(state, toRerouteId(id))

  for (const subgraph of subgraphs) {
    const remapped = remapRerouteIds(subgraph, usedRerouteIds, state)
    if (remapped.size > 0) patchRerouteReferences(subgraph, remapped)
  }
}

/**
 * Remaps duplicate reroute IDs to unique values, updating `usedRerouteIds`
 * and `state.lastRerouteId` as new IDs are allocated.
 * @returns A map of old ID → new ID for reroutes that were remapped.
 */
function remapRerouteIds(
  subgraph: ExportedSubgraph,
  usedRerouteIds: Set<number>,
  state: LGraphState,
): Map<number, number> {
  return remapNumericIds(
    subgraph.reroutes ?? [],
    usedRerouteIds,
    () => mintRerouteId(state, usedRerouteIds),
    (id) => observeRerouteId(state, toRerouteId(id)),
    'reroute',
  )
}

function remapNumericIds(
  items: { id: number }[],
  usedIds: Set<number>,
  nextId: () => number,
  reserveId: (id: number) => void,
  entity: 'group' | 'link' | 'reroute',
): Map<number, number> {
  const remapped = new Map<number, number>()

  for (const item of items) {
    const oldId = item.id
    if (usedIds.has(oldId)) {
      const newId = nextId()
      remapped.set(oldId, newId)
      item.id = newId
      usedIds.add(newId)
      console.warn(
        `LiteGraph: duplicate subgraph ${entity} ID ${oldId} remapped to ${newId}`,
      )
    } else {
      usedIds.add(oldId)
      reserveId(oldId)
    }
  }

  return remapped
}

/** Patches every reference to a remapped reroute ID within a subgraph. */
function patchRerouteReferences(
  subgraph: ExportedSubgraph,
  remapped: Map<number, number>,
): void {
  for (const reroute of subgraph.reroutes ?? []) {
    if (reroute.parentId === undefined) continue
    const newParentId = remapped.get(reroute.parentId)
    if (newParentId !== undefined) reroute.parentId = newParentId
  }
  for (const link of [
    ...(subgraph.links ?? []),
    ...(subgraph.floatingLinks ?? []),
  ]) {
    if (link.parentId === undefined) continue
    const newParentId = remapped.get(link.parentId)
    if (newParentId !== undefined) link.parentId = toRerouteId(newParentId)
  }
}

/**
 * Topologically sorts subgraph definitions so that leaf subgraphs (those
 * that no other subgraph depends on) are configured first. This ensures
 * that when a SubgraphNode is configured, the subgraph definition it
 * references already has its nodes, links, and inputs populated.
 *
 * Falls back to the original order if no reordering is needed or if the
 * dependency graph contains cycles.
 */
export function topologicalSortSubgraphs(
  subgraphs: ExportedSubgraph[],
): ExportedSubgraph[] {
  const subgraphIds = new Set(subgraphs.map((sg) => sg.id))
  const byId = new Map(subgraphs.map((sg) => [sg.id, sg]))

  const dependents = new Map<string, Set<string>>()
  const inDegree = new Map<string, number>()
  for (const id of subgraphIds) {
    dependents.set(id, new Set())
    inDegree.set(id, 0)
  }

  for (const sg of subgraphs) {
    for (const node of sg.nodes ?? []) {
      const nodeDependents = dependents.get(node.type)
      if (nodeDependents && !nodeDependents.has(sg.id)) {
        nodeDependents.add(sg.id)
        inDegree.set(sg.id, (inDegree.get(sg.id) ?? 0) + 1)
      }
    }
  }

  const queue: string[] = []
  for (const [id, degree] of inDegree) {
    if (degree === 0) queue.push(id)
  }

  const sorted: ExportedSubgraph[] = []
  while (queue.length > 0) {
    const id = queue.shift()!
    sorted.push(byId.get(id)!)
    for (const dependent of dependents.get(id) ?? []) {
      const newDegree = (inDegree.get(dependent) ?? 1) - 1
      inDegree.set(dependent, newDegree)
      if (newDegree === 0) queue.push(dependent)
    }
  }

  const emitted = new Set(sorted)
  return [...sorted, ...subgraphs.filter((sg) => !emitted.has(sg))]
}

function patchSubgraphNodeReferences(
  rootNodes: ISerialisedNode[],
  subgraphIdSet: Set<string>,
  remapBySubgraph: Map<string, Map<NodeId, SerializedNodeId>>,
): void {
  for (const node of rootNodes) {
    if (!subgraphIdSet.has(node.type)) continue
    const remappedIds = remapBySubgraph.get(node.type)
    if (!remappedIds) continue

    patchProxyWidgetReferences(node.properties?.proxyWidgets, remappedIds)
    patchPreviewExposureReferences(
      node.properties?.previewExposures,
      remappedIds,
    )
  }
}

function patchProxyWidgetReferences(
  property: NodeProperty | undefined,
  remappedIds: Map<NodeId, SerializedNodeId>,
): void {
  if (!Array.isArray(property)) return
  for (const entry of property) {
    if (!Array.isArray(entry)) continue
    const newId = remappedIds.get(toNodeId(entry[0]))
    if (newId !== undefined) entry[0] = String(newId)
  }
}

function patchPreviewExposureReferences(
  property: NodeProperty | undefined,
  remappedIds: Map<NodeId, SerializedNodeId>,
): void {
  if (!Array.isArray(property)) return
  for (const entry of property) {
    if (
      typeof entry !== 'object' ||
      entry === null ||
      !('sourceNodeId' in entry) ||
      typeof entry.sourceNodeId !== 'string'
    )
      continue
    const newId = remappedIds.get(toNodeId(entry.sourceNodeId))
    if (newId !== undefined) entry.sourceNodeId = String(newId)
  }
}
