import { BATCHABLE_OPS } from '@comfyorg/comfy-multi-player'
import type { Actor, Op, Stamp } from '@comfyorg/comfy-multi-player'

import { createUuidv4 } from '@/utils/uuid'

import type { DocOp } from './docFrameClient'
import type { GraphOperation } from './graphOperations'

export const WIRE_MAX_OPS_PER_BATCH = 256
export const WIRE_MAX_BATCH_BYTES = 4 * 1024 * 1024
const STAMP_LIFT_HEADROOM = WIRE_MAX_OPS_PER_BATCH * 2 * 16

export interface MintContext {
  actor: Actor
  baseVersion: number
}

export function mintOpId(): string {
  return createUuidv4().replaceAll('-', '')
}

function withEnvelope<T extends GraphOperation>(
  operation: T,
  { actor, baseVersion }: MintContext,
): T & { op_id: string; actor: Actor; base_version: number; stamp: Stamp } {
  return {
    ...operation,
    op_id: mintOpId(),
    actor,
    base_version: baseVersion,
    stamp: [baseVersion, actor],
  }
}

export function mintWireOps(
  operations: GraphOperation[],
  context: MintContext,
): Op[] {
  return operations.map((operation) => withEnvelope(operation, context))
}

function isBatchable(op: Op): boolean {
  return (BATCHABLE_OPS as readonly string[]).includes(op.op)
}

export interface SizedOp {
  readonly op: Op
  readonly wire: DocOp
  readonly bytes: number
}

interface Envelope {
  readonly op: string
  readonly op_id: string
  readonly actor: Actor
  readonly base_version: number
  readonly stamp: Stamp
}

type WireOp = DocOp & Envelope

const WIRE_SCALAR_FIELDS = {
  op: 'string',
  op_id: 'string',
  actor: 'string',
  base_version: 'number',
} as const

function isStamp(value: unknown): value is Stamp {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'string'
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isWireOp(value: unknown): value is WireOp {
  if (!isRecord(value)) return false
  const scalarsTyped = Object.entries(WIRE_SCALAR_FIELDS).every(
    ([field, type]) => typeof value[field] === type,
  )
  return scalarsTyped && isStamp(value.stamp)
}

function envelopeOf({
  op,
  op_id,
  actor,
  base_version,
  stamp,
}: Envelope): Envelope {
  return { op, op_id, actor, base_version, stamp: [stamp[0], stamp[1]] }
}

function sameEnvelope(a: Envelope, b: Envelope): boolean {
  return (
    a.op === b.op &&
    a.op_id === b.op_id &&
    a.actor === b.actor &&
    a.base_version === b.base_version &&
    a.stamp[0] === b.stamp[0] &&
    a.stamp[1] === b.stamp[1]
  )
}

export type WireMeasurement =
  | { readonly admitted: true; readonly sized: SizedOp }
  | { readonly admitted: false; readonly op: Op; readonly cause: unknown }

function stringifyOp(op: Op): { json: string } | { cause: unknown } {
  try {
    const json: unknown = JSON.stringify(op)
    return typeof json === 'string'
      ? { json }
      : { cause: new TypeError('Operation did not serialize to JSON') }
  } catch (cause) {
    return { cause }
  }
}

function rejected(op: Op, message: string): WireMeasurement {
  return { admitted: false, op, cause: new TypeError(message) }
}

export function measureWireOp(op: Op): WireMeasurement {
  const minted = envelopeOf(op)
  const serialized = stringifyOp(op)
  if ('cause' in serialized)
    return { admitted: false, op, cause: serialized.cause }
  const wire: unknown = JSON.parse(serialized.json)
  if (!isWireOp(wire))
    return rejected(op, 'Operation did not serialize to a wire object')
  if (!sameEnvelope(wire, minted))
    return rejected(op, 'Operation serialized with a different envelope')
  if (!sameEnvelope(op, minted))
    return rejected(op, 'Operation changed its envelope while serializing')
  return {
    admitted: true,
    sized: {
      op,
      wire,
      bytes: new TextEncoder().encode(serialized.json).length,
    },
  }
}

export function chunkWireOps(ops: readonly SizedOp[]): SizedOp[][] {
  const batches: SizedOp[][] = []
  let current: SizedOp[] = []
  let currentBytes = 0

  const flush = (): void => {
    if (current.length > 0) batches.push(current)
    current = []
    currentBytes = 0
  }

  for (const sized of ops) {
    if (!isBatchable(sized.op)) {
      flush()
      batches.push([sized])
      continue
    }
    const overOps = current.length + 1 > WIRE_MAX_OPS_PER_BATCH
    const overBytes =
      current.length > 0 &&
      currentBytes + sized.bytes > WIRE_MAX_BATCH_BYTES - STAMP_LIFT_HEADROOM
    if (overOps || overBytes) flush()
    current.push(sized)
    currentBytes += sized.bytes
  }
  flush()
  return batches
}
