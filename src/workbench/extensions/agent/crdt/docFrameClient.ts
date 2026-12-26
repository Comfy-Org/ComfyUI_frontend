import { SCHEMA_VERSION } from '@comfyorg/comfy-multi-player'
import type { DocOpsResultData, DocResetData } from '@comfyorg/ingest-types'
import { zDocSubscribedData, zDocUpdateData } from '@comfyorg/ingest-types/zod'
import { reportError } from '@comfyorg/telemetry/reportError'

import type { CatalogRefusalDetail } from './docFrameCodes'
import {
  MAX_REFUSED_CLASS_LENGTH,
  MAX_REFUSED_CLASSES,
  SERVER_DOC_FRAME_TYPES,
} from './docFrameCodes'

export const DOC_PROTOCOL_VERSION = 1
/** Keep this encoded-field cap aligned with cloud's `MaxDocFrameB64Len`. */
const MAX_DOC_UPDATE_B64_LENGTH = 8 << 20
const MAX_WORKFLOW_ID_LENGTH = 128
const MAX_ACTOR_LENGTH = 256
const MAX_AWARENESS_STATE_BYTES = 8 << 10
const MAX_DOC_OPS_PER_FRAME = 256
const MAX_OP_ID_LENGTH = 128
const MAX_ERROR_CODE_LENGTH = 128
const MAX_ERROR_MESSAGE_LENGTH = 8 << 10
const RESERVED_SYSTEM_ACTOR = 'system:mint'
const BASE64_SINGLE_PADDING_END = /[AEIMQUYcgkosw048]=$/
const BASE64_DOUBLE_PADDING_END = /[AQgw]==$/
const utf8 = new TextEncoder()

export interface DocOp {
  op_id: string
  actor: string
  [key: string]: unknown
}

export interface DocUpdate {
  workflowId: string
  seq: number
  lineageSeq?: number
  update: Uint8Array
  actor?: string
  /** Accepted semantic op identities folded into this effect frame (DQ-9). */
  opIds?: string[]
}

export interface DocSubscribed extends CatalogRefusalDetail {
  workflowId: string
  ok: boolean
  seq?: number
  lineageSeq?: number
  expectedSeq?: number
  code?: string
  message?: string
}

export interface DocOpFailure {
  index: number
  /** Absent when the relay cannot map the failing index to an op id. */
  op_id?: string
  code: string
  message: string
}

export interface DocOpsResult {
  workflowId: string
  ok: boolean
  seq?: number
  applied: string[]
  skipped: string[]
  lwwDropped?: DocOpsResultData['lww_dropped']
  code?: string
  message?: string
  /** Validated diagnostics for the first rejected operation in a batch. */
  failed?: DocOpFailure
}

export interface DocReseedResult {
  workflowId: string
  ok: boolean
  seq?: number
  outcome?: string
  code?: string
  message?: string
}

interface DocAwareness {
  workflowId: string
  actor: string
  state?: Record<string, unknown>
  expiresAt?: number
}

/**
 * Host→follower lineage break: the document was re-minted, so updates from
 * before this frame do NOT compose with what comes after. Deliberately
 * payload-less — the fresh state arrives through the ordinary subscribe
 * catch-up path, never a second snapshot channel.
 */
export interface DocReset {
  workflowId: string
  seq: number
  lineageSeq: number
  actor?: string
}

export type ServerDocFrame =
  | { type: 'doc_update'; data: DocUpdate }
  | { type: 'doc_subscribed'; data: DocSubscribed }
  | { type: 'doc_ops_result'; data: DocOpsResult }
  | { type: 'doc_reset'; data: DocReset }
  | { type: 'doc_reseed_result'; data: DocReseedResult }
  | { type: 'awareness'; data: DocAwareness }

/** A frame as it travels the wire, before {@link parseServerDocFrame} reads it. */
export interface DocFrameTransport {
  /**
   * Best-effort send. Returns `true` when the frame left the transport and
   * `false` when the transport cannot currently carry it (socket not OPEN).
   *
   * It MUST NOT throw. "The socket is not connected yet" is a normal,
   * recoverable state of a follower that mounted while `createSocket` was still
   * awaiting its auth token — not an exception. Throwing here aborted the
   * `watch(..., { immediate: true })` subscribe (leaving the follower
   * permanently inert) and aborted `onBeforeUnmount` before `client.destroy()`
   * (leaking listeners and a live projector). Callers reconcile intent against
   * the returned boolean instead.
   */
  send(frame: string): boolean
  addEventListener(type: string, listener: EventListener): void
  removeEventListener(type: string, listener: EventListener): void
}

interface WireData {
  v?: unknown
  workflow_id?: unknown
  seq?: unknown
  expected_seq?: unknown
  update_b64?: unknown
  actor?: unknown
  op_ids?: unknown
  ok?: unknown
  code?: unknown
  message?: unknown
  applied?: unknown
  skipped?: unknown
  lww_dropped?: unknown
  failed?: unknown
  state?: unknown
  expires_at?: unknown
  index?: unknown
  op_id?: unknown
  outcome?: unknown
  lineage_seq?: unknown
  refused_classes?: unknown
  refused_total?: unknown
}

function decodeBase64(value: string): Uint8Array | null {
  if (value === '' || value.length % 4 !== 0) return null
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0
  if (value.length > MAX_DOC_UPDATE_B64_LENGTH) return null

  // `atob` is permissive about missing padding, so require canonical standard
  // base64 before decoding the untrusted wire value.
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value)) return null

  if (padding === 2 && !BASE64_DOUBLE_PADDING_END.test(value)) return null
  if (padding === 1 && !BASE64_SINGLE_PADDING_END.test(value)) return null

  try {
    const binary = atob(value)
    return Uint8Array.from(binary, (character) => character.charCodeAt(0))
  } catch {
    return null
  }
}

export function encodeBase64(value: Uint8Array): string {
  let binary = ''
  for (const byte of value) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function parseWireData(value: unknown): WireData | null {
  return typeof value === 'object' && value !== null ? value : null
}

function parseRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null
}

function isAbsent(value: unknown): value is null | undefined {
  return value === null || value === undefined
}

function hasBoundedUtf8Length(value: string, maxBytes: number): boolean {
  return value.length <= maxBytes && utf8.encode(value).length <= maxBytes
}

function isValidWorkflowId(value: string): boolean {
  return (
    value.length > 0 &&
    hasBoundedUtf8Length(value, MAX_WORKFLOW_ID_LENGTH) &&
    !/[\0\n\r\t :*?[\]]/.test(value)
  )
}

function isValidActor(value: string): boolean {
  if (
    value.length === 0 ||
    !hasBoundedUtf8Length(value, MAX_ACTOR_LENGTH) ||
    /[\0\n\r\t ]/.test(value)
  )
    return false
  if (value === RESERVED_SYSTEM_ACTOR) return true
  const match = /^(?:agent|human):([^:]+):([^:]+)$/.exec(value)
  return match !== null
}

function isSendableActor(value: string): boolean {
  return value !== RESERVED_SYSTEM_ACTOR && isValidActor(value)
}

/**
 * Attribution on effect frames is advisory, unlike awareness's actor key.
 * Preserve the load-bearing effect and omit attribution that fails grammar.
 */
function parseAdvisoryActor(value: unknown): string | undefined {
  return typeof value === 'string' && isValidActor(value) ? value : undefined
}

function isSequence(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function parseSequence(value: unknown): number | null {
  if (isSequence(value)) return value
  if (
    typeof value === 'bigint' &&
    value >= 0n &&
    value <= BigInt(Number.MAX_SAFE_INTEGER)
  )
    return Number(value)
  return null
}

function isValidOpId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    hasBoundedUtf8Length(value, MAX_OP_ID_LENGTH) &&
    !/[\0\n\r\t]/.test(value)
  )
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= MAX_DOC_OPS_PER_FRAME &&
    value.every(isValidOpId)
  )
}

function parseBoundedString(
  value: unknown,
  maxBytes: number,
): string | undefined {
  return typeof value === 'string' && hasBoundedUtf8Length(value, maxBytes)
    ? value
    : undefined
}

/**
 * The relay serializes `applied`/`skipped` with `omitempty`, so an empty list
 * arrives as an absent field. Absent means empty; present-but-malformed is a
 * protocol violation.
 */
function parseOptionalStringArray(value: unknown): string[] | null {
  if (isAbsent(value)) return []
  return isStringArray(value) ? value : null
}

function parseDocOpFailure(value: unknown): DocOpFailure | null {
  const failure = parseWireData(value)
  if (
    failure === null ||
    !isSequence(failure.index) ||
    (!isAbsent(failure.op_id) && !isValidOpId(failure.op_id)) ||
    typeof failure.code !== 'string' ||
    !hasBoundedUtf8Length(failure.code, MAX_ERROR_CODE_LENGTH) ||
    typeof failure.message !== 'string' ||
    !hasBoundedUtf8Length(failure.message, MAX_ERROR_MESSAGE_LENGTH)
  )
    return null

  return {
    index: failure.index,
    ...(!isAbsent(failure.op_id) && { op_id: failure.op_id }),
    code: failure.code,
    message: failure.message,
  }
}

// Defense in depth behind the server's identical cap. The counts are not
// byte-identical: Go's json.Marshal HTML-escapes `<`, `>` and `&`, so the
// server always counts >= this and is the stricter of the two.
function encodedJsonSize(value: Record<string, unknown>): number | null {
  try {
    const encoded = JSON.stringify(value)
    if (encoded.length > MAX_AWARENESS_STATE_BYTES) return encoded.length
    return utf8.encode(encoded).length
  } catch {
    return null
  }
}

function isPlainObject(value: object): boolean {
  if (Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/**
 * Go's `encoding/json` escapes `<`, `>`, `&`, U+2028 and U+2029 as six-byte
 * sequences before the server checks the 8 KiB cap.
 */
function goEscapeOverhead(encoded: string): { chars: number; bytes: number } {
  const ascii = encoded.match(/[<>&]/g)?.length ?? 0
  const lineSeparators = encoded.match(/[\u2028\u2029]/g)?.length ?? 0
  return {
    chars: ascii * 5 + lineSeparators * 5,
    bytes: ascii * 5 + lineSeparators * 3
  }
}

function encodeAwarenessState(value: unknown): Record<string, unknown> | null {
  try {
    if (typeof value !== 'object' || value === null || !isPlainObject(value))
      return null
    const encoded = JSON.stringify(value)
    const overhead = goEscapeOverhead(encoded)
    if (encoded.length + overhead.chars > MAX_AWARENESS_STATE_BYTES) return null
    if (
      utf8.encode(encoded).length + overhead.bytes >
      MAX_AWARENESS_STATE_BYTES
    )
      return null
    return parseRecord(JSON.parse(encoded))
  } catch {
    return null
  }
}

function parseDocReseedResult(
  workflowId: string,
  ok: boolean,
  data: WireData,
): DocReseedResult {
  const outcome = parseBoundedString(data.outcome, MAX_ERROR_CODE_LENGTH)
  const code = parseBoundedString(data.code, MAX_ERROR_CODE_LENGTH)
  const message = parseBoundedString(data.message, MAX_ERROR_MESSAGE_LENGTH)
  return {
    workflowId,
    ok,
    ...(isSequence(data.seq) && { seq: data.seq }),
    ...(outcome !== undefined && { outcome }),
    ...(code !== undefined && { code }),
    ...(message !== undefined && { message }),
  }
}

// The generated contract defines an accepted ack's omitted lineage_seq as
// lineage 0, which is what the host's omitempty encoding sends for a
// document whose lineage began at 0.
function parseSubscribedLineage(value: unknown): number | null {
  const parsed = zDocSubscribedData.shape.lineage_seq.safeParse(value)
  if (!parsed.success) return null
  return parsed.data === undefined ? 0 : parseSequence(parsed.data)
}

function parseDocSubscribed(
  workflowId: string,
  ok: boolean,
  data: WireData,
): DocSubscribed | null {
  const lineageSeq = ok ? parseSubscribedLineage(data.lineage_seq) : undefined
  if (lineageSeq === null) return null
  const code = parseBoundedString(data.code, MAX_ERROR_CODE_LENGTH)
  const message = parseBoundedString(data.message, MAX_ERROR_MESSAGE_LENGTH)
  return {
    workflowId,
    ok,
    ...(isSequence(data.seq) && { seq: data.seq }),
    ...(lineageSeq !== undefined && { lineageSeq }),
    ...(isSequence(data.expected_seq) && { expectedSeq: data.expected_seq }),
    ...(code !== undefined && { code }),
    ...(message !== undefined && { message }),
    ...(!ok && code === 'catalog_mismatch' && parseCatalogRefusal(data)),
  }
}

function isRefusedClassName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_REFUSED_CLASS_LENGTH
  )
}

function parseRefusedClasses(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_REFUSED_CLASSES)
    return undefined
  const names: unknown[] = value
  return names.every(isRefusedClassName) ? [...names] : undefined
}

function parseCatalogRefusal(data: WireData): CatalogRefusalDetail {
  const refusedClasses = parseRefusedClasses(data.refused_classes)
  const total = data.refused_total
  const validTotal =
    typeof total === 'number' && Number.isSafeInteger(total) && total >= 0
  return {
    ...(refusedClasses !== undefined && { refusedClasses }),
    ...(validTotal && { refusedTotal: total }),
  }
}

type ServerFrameParsers = {
  [K in ServerDocFrame['type']]: (
    workflowId: string,
    data: WireData,
  ) => Extract<ServerDocFrame, { type: K }> | null
}

function parseResultMetadata(data: WireData) {
  const code = parseBoundedString(data.code, MAX_ERROR_CODE_LENGTH)
  const message = parseBoundedString(data.message, MAX_ERROR_MESSAGE_LENGTH)
  const seq = parseSequence(data.seq)
  return {
    ...(seq !== null && { seq }),
    ...(code !== undefined && { code }),
    ...(message !== undefined && { message }),
  }
}

function fitsAwarenessBudget(state: Record<string, unknown>): boolean {
  const stateSize = encodedJsonSize(state)
  return stateSize !== null && stateSize <= MAX_AWARENESS_STATE_BYTES
}

type AwarenessStateResult =
  | { kind: 'present'; state: Record<string, unknown> }
  | { kind: 'absent' }
  | { kind: 'invalid' }

function parseAwarenessState(value: unknown): AwarenessStateResult {
  if (isAbsent(value)) return { kind: 'absent' }
  const state = parseRecord(value)
  if (state === null || !fitsAwarenessBudget(state)) return { kind: 'invalid' }
  return { kind: 'present', state }
}

function parseDocUpdateLineage(value: unknown): number | null {
  const parsed = zDocUpdateData.shape.lineage_seq.safeParse(value)
  return parsed.success ? parseSequence(parsed.data) : null
}

function parseDocUpdateBytes(value: unknown): Uint8Array | null {
  return typeof value === 'string' ? decodeBase64(value) : null
}

function parseDocUpdateFrame(
  workflowId: string,
  data: WireData,
): Extract<ServerDocFrame, { type: 'doc_update' }> | null {
  const seq = parseSequence(data.seq)
  const lineageSeq = parseDocUpdateLineage(data.lineage_seq)
  const update = parseDocUpdateBytes(data.update_b64)
  if (seq === null || lineageSeq === null || update === null) return null
  if (!isAbsent(data.op_ids) && !isStringArray(data.op_ids)) return null
  const actor = parseAdvisoryActor(data.actor)
  return {
    type: 'doc_update',
    data: {
      workflowId,
      seq,
      lineageSeq,
      update,
      ...(actor !== undefined && { actor }),
      ...(isStringArray(data.op_ids) && { opIds: data.op_ids }),
    },
  }
}

const serverFrameParsers: ServerFrameParsers = {
  doc_update: parseDocUpdateFrame,
  doc_subscribed: (workflowId, data) => {
    if (typeof data.ok !== 'boolean') return null
    const subscribed = parseDocSubscribed(workflowId, data.ok, data)
    return subscribed && { type: 'doc_subscribed', data: subscribed }
  },
  doc_ops_result: (workflowId, data) => {
    if (typeof data.ok !== 'boolean') return null
    const applied = parseOptionalStringArray(data.applied)
    const skipped = parseOptionalStringArray(data.skipped)
    const lwwDropped = parseOptionalStringArray(data.lww_dropped)
    if (applied === null || skipped === null || lwwDropped === null) return null
    const skippedIds = new Set(skipped)
    if (lwwDropped.some((opId) => !skippedIds.has(opId))) return null
    const failed = parseDocOpFailure(data.failed) ?? undefined
    return {
      type: 'doc_ops_result',
      data: {
        workflowId,
        ok: data.ok,
        applied,
        skipped,
        ...(lwwDropped.length > 0 && { lwwDropped }),
        ...parseResultMetadata(data),
        ...(failed !== undefined && { failed }),
      },
    }
  },
  doc_reset: (workflowId, data) => {
    const reset: Partial<Record<keyof DocResetData, unknown>> = data
    const seq = parseSequence(reset.seq)
    const lineageSeq = parseSequence(reset.lineage_seq)
    if (seq === null || lineageSeq === null) return null
    const actor = parseAdvisoryActor(reset.actor)
    return {
      type: 'doc_reset',
      data: {
        workflowId,
        seq,
        lineageSeq,
        ...(actor !== undefined && { actor }),
      },
    }
  },
  doc_reseed_result: (workflowId, data) =>
    typeof data.ok === 'boolean'
      ? {
          type: 'doc_reseed_result',
          data: parseDocReseedResult(workflowId, data.ok, data),
        }
      : null,
  awareness: (workflowId, data) => {
    if (typeof data.actor !== 'string' || !isValidActor(data.actor)) return null
    const parsed = parseAwarenessState(data.state)
    if (parsed.kind === 'invalid') return null
    if (!isAbsent(data.expires_at) && !isSequence(data.expires_at)) return null
    return {
      type: 'awareness',
      data: {
        workflowId,
        actor: data.actor,
        ...(parsed.kind === 'present' && { state: parsed.state }),
        ...(isSequence(data.expires_at) && { expiresAt: data.expires_at }),
      },
    }
  },
}

export function parseServerDocFrame(value: unknown): ServerDocFrame | null {
  if (typeof value !== 'object' || value === null) return null
  const frame = value as { type?: unknown; data?: unknown }
  const data = parseWireData(frame.data)
  if (
    data === null ||
    data.v !== DOC_PROTOCOL_VERSION ||
    typeof data.workflow_id !== 'string' ||
    !isValidWorkflowId(data.workflow_id)
  )
    return null

  if (typeof frame.type !== 'string' || !isServerFrameType(frame.type))
    return null
  return serverFrameParsers[frame.type](data.workflow_id, data)
}

function isServerFrameType(type: string): type is ServerDocFrame['type'] {
  return Object.hasOwn(serverFrameParsers, type)
}

export class DocFrameClient extends EventTarget {
  private readonly listeners = new Map<string, EventListener>()
  private readonly reportedAwarenessRejections = new Set<string>()

  constructor(private readonly transport: DocFrameTransport) {
    super()
    const reportedTypes = new Set<string>()
    for (const type of SERVER_DOC_FRAME_TYPES) {
      const listener: EventListener = (event) => {
        if (!(event instanceof CustomEvent)) return
        const parsed = parseServerDocFrame({ type, data: event.detail })
        if (parsed) {
          this.dispatchEvent(new CustomEvent(type, { detail: parsed.data }))
          return
        }
        if (reportedTypes.has(type)) return
        reportedTypes.add(type)
        reportError(new Error('Discarded invalid server document frame'), {
          surface: 'agent',
          errorType: 'agent_crdt_invalid_server_frame',
          tags: { frame_type: type },
          level: 'warning',
        })
      }
      this.listeners.set(type, listener)
      transport.addEventListener(type, listener)
    }
  }

  /** @returns whether the subscribe frame actually left the transport. */
  subscribe(
    workflowId: string,
    stateVector: Uint8Array,
    knownLineageSeq = 0,
  ): boolean {
    return this.send('doc_subscribe', {
      v: DOC_PROTOCOL_VERSION,
      workflow_id: workflowId,
      state_vector_b64: encodeBase64(stateVector),
      known_lineage_seq: knownLineageSeq,
      supports_reseed: true,
      schema_version: SCHEMA_VERSION,
    })
  }

  reseed(
    workflowId: string,
    expectedSeq: number,
    workflow: Record<string, unknown>,
  ): boolean {
    return this.send('doc_reseed', {
      v: DOC_PROTOCOL_VERSION,
      workflow_id: workflowId,
      expected_seq: expectedSeq,
      workflow,
    })
  }

  /** @returns whether the unsubscribe frame actually left the transport. */
  unsubscribe(workflowId: string): boolean {
    return this.send('doc_unsubscribe', {
      v: DOC_PROTOCOL_VERSION,
      workflow_id: workflowId,
    })
  }

  /** @returns whether the ops frame actually left the transport. */
  sendOps(workflowId: string, tab: string, ops: readonly DocOp[]): boolean {
    return this.send('doc_ops', {
      v: DOC_PROTOCOL_VERSION,
      workflow_id: workflowId,
      tab,
      ops,
    })
  }

  /** @returns whether the awareness frame actually left the transport. */
  sendAwareness(workflowId: string, actor: string, state?: unknown): boolean {
    if (!isValidWorkflowId(workflowId))
      return this.rejectAwareness('workflow_id')
    if (!isSendableActor(actor)) return this.rejectAwareness('actor')

    const encodedState = isAbsent(state)
      ? undefined
      : encodeAwarenessState(state)
    if (encodedState === null) return this.rejectAwareness('state')

    return this.send('awareness', {
      v: DOC_PROTOCOL_VERSION,
      workflow_id: workflowId,
      actor,
      ...(encodedState !== undefined && { state: encodedState })
    })
  }

  private rejectAwareness(reason: string): false {
    if (!this.reportedAwarenessRejections.has(reason)) {
      this.reportedAwarenessRejections.add(reason)
      reportError(new Error('Discarded invalid outgoing awareness frame'), {
        surface: 'agent',
        errorType: 'agent_crdt_invalid_outgoing_frame',
        tags: { reason },
        level: 'warning'
      })
    }
    return false
  }

  destroy(): void {
    for (const [type, listener] of this.listeners)
      this.transport.removeEventListener(type, listener)
    this.listeners.clear()
  }

  private send(type: string, data: Record<string, unknown>): boolean {
    return this.transport.send(JSON.stringify({ type, data }))
  }
}
