import type { LGraph } from '@comfyorg/graph-model/entityRegistry'

import type {
  ISerialisedGroup,
  ISerialisedNode,
  SerialisableLLink,
} from '@comfyorg/graph-model/serialisation'
import { toGroupId } from '@comfyorg/graph-model/groupId'
import type { GroupId } from '@comfyorg/graph-model/groupId'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { toRerouteId } from '@comfyorg/graph-model/rerouteId'
import type { RerouteId } from '@comfyorg/graph-model/rerouteId'

export interface LGraphState {
  lastGroupId: number
  lastNodeId: number
  lastLinkId: LinkId
  lastRerouteId: RerouteId
}

export interface ReservedIdIndex {
  has(id: number): boolean
  collect(): ReadonlySet<number>
}

type ReservedIds = ReadonlySet<number> | ReservedIdIndex

export function createLGraphState(): LGraphState {
  return {
    lastGroupId: 0,
    lastNodeId: 0,
    lastLinkId: toLinkId(0),
    lastRerouteId: toRerouteId(0),
  }
}

export function collectReservedNodeIds(
  rootGraph: Pick<LGraph, 'nodes' | 'subgraphs'>,
  rootNodes?: ISerialisedNode[] | null,
): Set<NodeId> {
  return new Set([
    ...(rootNodes ?? []).map((node) => toNodeId(node.id)),
    ...[rootGraph, ...rootGraph.subgraphs.values()].flatMap((owner) =>
      owner.nodes.map((node) => node.id),
    ),
  ])
}

export function collectReservedGroupIds(
  graph: Pick<LGraph, 'groups' | 'subgraphs'>,
  serializedGroups?: ISerialisedGroup[] | null,
): Set<number> {
  return new Set<number>([
    ...(serializedGroups ?? []).map((group) => group.id),
    ...[graph, ...graph.subgraphs.values()].flatMap((owner) =>
      owner.groups.map((group) => group.id),
    ),
  ])
}

export function collectReservedLinkIds(
  graph: Pick<LGraph, 'links' | 'floatingLinks' | 'subgraphs'>,
  serializedFloatingLinks?: SerialisableLLink[] | null,
): Set<number> {
  return new Set([
    ...(serializedFloatingLinks ?? []).map((link) => link.id),
    ...[graph, ...graph.subgraphs.values()].flatMap((owner) => [
      ...owner.links.keys(),
      ...owner.floatingLinks.keys(),
    ]),
  ])
}

export function linkIdReservations(
  graph: Pick<LGraph, 'links' | 'floatingLinks' | 'subgraphs'>,
): ReservedIdIndex {
  return {
    has: (id) => {
      const linkId = toLinkId(id)
      return [graph, ...graph.subgraphs.values()].some(
        (owner) => owner.links.has(linkId) || owner.floatingLinks.has(linkId),
      )
    },
    collect: () => collectReservedLinkIds(graph),
  }
}

export function collectReservedRerouteIds(
  graph: Pick<LGraph, 'reroutes' | 'subgraphs'>,
): Set<number> {
  return new Set<number>(
    [graph, ...graph.subgraphs.values()].flatMap((owner) =>
      [...owner.reroutes.values()].map((reroute) => reroute.id),
    ),
  )
}

export function rerouteIdReservations(
  graph: Pick<LGraph, 'reroutes' | 'subgraphs'>,
): ReservedIdIndex {
  return {
    has: (id) => {
      const rerouteId = toRerouteId(id)
      return [graph, ...graph.subgraphs.values()].some((owner) =>
        owner.reroutes.has(rerouteId),
      )
    },
    collect: () => collectReservedRerouteIds(graph),
  }
}

export function findNextAvailableId(
  usedIds: ReadonlySet<number>,
  startAt = 1,
): number {
  let candidate = Number.isSafeInteger(startAt) && startAt > 0 ? startAt : 1
  while (usedIds.has(candidate)) {
    candidate = candidate === Number.MAX_SAFE_INTEGER ? 1 : candidate + 1
  }
  return candidate
}

function mintSequentialId(lastId: number, reservedIds: ReservedIds): number {
  if (Number.isSafeInteger(lastId) && lastId >= 0) {
    const nextId = lastId + 1
    if (Number.isSafeInteger(nextId) && !reservedIds.has(nextId)) return nextId
  }
  const usedIds = 'collect' in reservedIds ? reservedIds.collect() : reservedIds
  return findNextAvailableId(usedIds, lastId + 1)
}

export type NodeIdMintMode = 'sequential' | 'crdt-disjoint'

export const AGENT_RESERVED_BIT = 1n << 40n
export const CRDT_DISJOINT_FLOOR = 1n << 41n
const CRDT_RANDOM_BIT_COUNT = 52

function mintCrdtDisjointId(reservedIds: ReservedIds): number {
  const random = BigInt(Math.floor(Math.random() * 2 ** CRDT_RANDOM_BIT_COUNT))
  let id = (random & ~AGENT_RESERVED_BIT) | CRDT_DISJOINT_FLOOR
  const partitionStart = id & ~((1n << 40n) - 1n)
  while (reservedIds.has(Number(id))) {
    const lowBits = (id + 1n) & ((1n << 40n) - 1n)
    id = partitionStart | lowBits
  }
  return Number(id)
}

function isExactIntegerLiteral(text: string): boolean {
  const match = /^[+-]?(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d+))?$/i.exec(
    text,
  )
  if (!match) return false
  const intPart = match.at(1) ?? ''
  const fracPart = match.at(2) || match.at(3) || ''
  const expPart = match.at(4)
  const pointIndex = intPart.length + (expPart ? Number(expPart) : 0)
  return /^0*$/.test((intPart + fracPart).slice(Math.max(0, pointIndex)))
}

function safeIntegerValueOf(id: NodeId): number | undefined {
  if (!isExactIntegerLiteral(id)) return undefined
  const numeric = Number(id)
  return Number.isSafeInteger(numeric) ? numeric : undefined
}

export function isReservedBitRangeNodeId(id: NodeId): boolean {
  const numeric = safeIntegerValueOf(id)
  return numeric !== undefined && BigInt(numeric) >= AGENT_RESERVED_BIT
}

export function matchesReservedBitConvention(id: NodeId): boolean {
  const numeric = safeIntegerValueOf(id)
  if (numeric === undefined) return false
  const big = BigInt(numeric)
  if (big < AGENT_RESERVED_BIT) return false
  return (big & AGENT_RESERVED_BIT) !== 0n || (big & CRDT_DISJOINT_FLOOR) !== 0n
}

export function mintNodeId(
  state: LGraphState,
  mode: NodeIdMintMode,
  reservedIds: ReservedIds,
): NodeId {
  if (mode === 'crdt-disjoint') return toNodeId(mintCrdtDisjointId(reservedIds))
  const next = mintSequentialId(state.lastNodeId, reservedIds)
  const id = next < AGENT_RESERVED_BIT ? next : mintSequentialId(0, reservedIds)
  state.lastNodeId = id
  return toNodeId(id)
}

export function mintGroupId(
  state: LGraphState,
  reservedIds: ReservedIds,
): GroupId {
  const id = mintSequentialId(state.lastGroupId, reservedIds)
  state.lastGroupId = id
  return toGroupId(id)
}

export function mintLinkId(
  state: LGraphState,
  reservedIds: ReservedIds,
  mode: NodeIdMintMode = 'sequential',
): LinkId {
  if (mode === 'crdt-disjoint') return toLinkId(mintCrdtDisjointId(reservedIds))
  const lastLinkId = Number(state.lastLinkId)
  const id = mintSequentialId(lastLinkId, reservedIds)
  state.lastLinkId = toLinkId(id)
  return toLinkId(id)
}

export function mintRerouteId(
  state: LGraphState,
  reservedIds: ReservedIds,
): RerouteId {
  const lastRerouteId = Number(state.lastRerouteId)
  const id = mintSequentialId(lastRerouteId, reservedIds)
  state.lastRerouteId = toRerouteId(id)
  return toRerouteId(id)
}

export function observeNodeId(state: LGraphState, id: NodeId): void {
  const numericId = Number(id)
  if (
    Number.isSafeInteger(numericId) &&
    numericId >= 0 &&
    numericId < AGENT_RESERVED_BIT &&
    numericId > state.lastNodeId
  ) {
    state.lastNodeId = numericId
  }
}

export function observeGroupId(state: LGraphState, id: GroupId): void {
  if (Number.isSafeInteger(id) && id >= 0 && id > state.lastGroupId) {
    state.lastGroupId = id
  }
}

export function observeLinkId(
  state: LGraphState,
  id: LinkId,
  mode: NodeIdMintMode = 'sequential',
): void {
  if (
    Number.isSafeInteger(id) &&
    id >= 0 &&
    (mode === 'sequential' || id < AGENT_RESERVED_BIT) &&
    id > state.lastLinkId
  ) {
    state.lastLinkId = id
  }
}

export function observeRerouteId(state: LGraphState, id: RerouteId): void {
  if (Number.isSafeInteger(id) && id >= 0 && id > state.lastRerouteId) {
    state.lastRerouteId = id
  }
}
