import { DEFERRED_OPS, FROZEN_OPS } from '@comfyorg/comfy-multi-player'
import { isPlainObject } from 'es-toolkit'

const WIRE_OP_KINDS: readonly string[] = [...FROZEN_OPS, ...DEFERRED_OPS]

export interface WireOpEnvelope {
  op: string
  op_id: string
}

function isWireEnvelopeShaped(value: unknown): value is WireOpEnvelope {
  if (!isPlainObject(value)) return false
  const { op, op_id } = value
  return (
    typeof op === 'string' &&
    WIRE_OP_KINDS.includes(op) &&
    typeof op_id === 'string' &&
    op_id.length > 0
  )
}

export type ParsedWireBatch =
  | { ok: true; ops: WireOpEnvelope[] }
  | { ok: false; reason: 'invalid_frame' }

export function parseWireOps(value: unknown): ParsedWireBatch {
  if (value === undefined) return { ok: true, ops: [] }
  if (!Array.isArray(value)) return { ok: false, reason: 'invalid_frame' }
  return value.every(isWireEnvelopeShaped)
    ? { ok: true, ops: value }
    : { ok: false, reason: 'invalid_frame' }
}

export function isValidDocOpsBatch(ops: WireOpEnvelope[]): boolean {
  if (ops.length === 0) return false
  const seen = new Set(ops.map((op) => op.op_id))
  return seen.size === ops.length
}
