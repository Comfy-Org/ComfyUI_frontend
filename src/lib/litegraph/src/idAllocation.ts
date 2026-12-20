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
  /** Counter, not an id — brand at the point a group is constructed. */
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

/**
 * `'sequential'` advances the local counter, wrapping to an unused safe integer
 * at the boundary.
 * `'crdt-disjoint'` is for a graph bound to the in-app agent's collaborative
 * doc, where a local mint can otherwise land on an id the agent independently
 * mints for the same doc — see {@link mintCrdtDisjointId}.
 */
export type NodeIdMintMode = 'sequential' | 'crdt-disjoint'

/**
 * The agent mints node ids as `2**40 | random52bits` (comfy-cli's
 * `mint_id()`), so bit 40 is always set. Forcing it CLEAR here, with bit 41
 * forced SET, partitions the two actors' ranges by construction (KA-5) — not
 * by odds — regardless of what `observeNodeId` has observed.
 *
 * Source of the `2**40 | random52bits` premise:
 * https://github.com/Comfy-Org/comfy-cli/blob/aec5220c4573fdc3ea89794572305d12a4d24e70/comfy_cli/workflow_ops.py#L65-L72
 * (`Comfy-Org/comfy-cli`'s `comfy_cli/workflow_ops.py:65-72`: `_ID_FLOOR = 1 << 40`,
 * `mint_id() -> _ID_FLOOR | random.getrandbits(52)`). If that reservation bit
 * ever changes there, this partition silently stops holding, and
 * {@link matchesReservedBitConvention} catches only part of that: it flags a
 * remote id with BOTH reserved bits clear. An agent mint that stopped setting
 * bit 40 but happened to set bit 41 would still pass it silently — and would
 * then be inside this app's own range.
 */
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

/**
 * Whether `text` denotes an EXACT integer, expanding exponent notation by
 * shifting the decimal point over `text`'s own digits rather than through
 * `Number`. `Number('4398046511104.0001')` rounds to exactly
 * `4398046511104` — a float can't distinguish that from a true integer —
 * so the fractional check has to run on the source digits, not the
 * coerced value.
 */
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

/**
 * `id`'s numeric value if it is a `NodeId` denoting an exact, safe-integer
 * value, or `undefined` for every non-exact or unsafe-integer
 * representation — a nonnumeric legacy id (`"named"`, `"57:3"`), a
 * fractional numeral (`"4398046511104.0001"`), or an integer outside the
 * safe range. Callers convert THIS value to a `BigInt`, rather than parsing
 * `id` itself with `BigInt(id)`: `Number` accepts exponent-form numeric
 * strings (`Number('2e12')` is a safe integer) but `BigInt`'s string
 * parsing does not, so `BigInt(id)` throws on exactly the ids this already
 * validated as in range.
 */
function safeIntegerValueOf(id: NodeId): number | undefined {
  if (!isExactIntegerLiteral(id)) return undefined
  const numeric = Number(id)
  return Number.isSafeInteger(numeric) ? numeric : undefined
}

/**
 * Whether the reserved-bit convention says anything about `id` at all: a
 * numeric integer at or above the agent's mint floor. A nonnumeric id — a
 * legacy `"named"` node, a `"57:3"` subgraph-scoped address — predates both
 * mints and carries no reservation to check (and is not a `BigInt`).
 */
export function isReservedBitRangeNodeId(id: NodeId): boolean {
  const numeric = safeIntegerValueOf(id)
  return numeric !== undefined && BigInt(numeric) >= AGENT_RESERVED_BIT
}

/**
 * Whether `id` carries EITHER reserved bit: the agent's
 * (`AGENT_RESERVED_BIT`) or this app's own disjoint floor
 * (`CRDT_DISJOINT_FLOOR`). It is deliberately this weak — it cannot tell the
 * two mints apart, and it accepts any id with bit 41 set whatever minted it.
 * So its exact guarantee is only that an id failing it has BOTH reserved bits
 * clear, i.e. it came from neither convention.
 *
 * Safe to call with any legal `NodeId`, including a nonnumeric legacy id
 * (`"named"`, `"57:3"`): those predate both mint conventions and carry no
 * reservation, so they return `false` here rather than throwing. Callers
 * that need to distinguish "carries no reservation because it's legacy"
 * from "carries no reservation despite being eligible" should check
 * {@link isReservedBitRangeNodeId} themselves.
 */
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
