import type { AgentSyncRefusalCode } from '@comfyorg/telemetry/types'

export const SERVER_DOC_FRAME_TYPES = [
  'doc_update',
  'doc_subscribed',
  'doc_ops_result',
  'doc_reset',
  'doc_reseed_result',
  'awareness'
] as const

export type ServerDocFrameType = (typeof SERVER_DOC_FRAME_TYPES)[number]

const PERMANENT_DOC_SUBSCRIBE_REFUSAL_CODES = [
  'schema_version_mismatch',
  'catalog_mismatch',
  'unsupported'
] as const
export type PermanentDocSubscribeRefusalCode =
  (typeof PERMANENT_DOC_SUBSCRIBE_REFUSAL_CODES)[number]

const PERMANENT_SUBSCRIBE_REFUSAL_CODES: ReadonlySet<string> = new Set(
  PERMANENT_DOC_SUBSCRIBE_REFUSAL_CODES
)

export function isPermanentSubscribeRefusalCode(
  code: string
): code is PermanentDocSubscribeRefusalCode {
  return PERMANENT_SUBSCRIBE_REFUSAL_CODES.has(code)
}

/**
 * What a `catalog_mismatch` subscribe refusal says about its cause: the node
 * classes the agent's own catalog knows (never user content), capped at
 * {@link MAX_REFUSED_CLASSES}, plus the uncapped problem count. Telemetry only.
 */
export interface CatalogRefusalDetail {
  refusedClasses?: string[]
  refusedTotal?: number
}

/** Mirrors the doc-frame spec's `refused_classes` maxItems. */
export const MAX_REFUSED_CLASSES = 8
/** Mirrors the spec's per-name maxLength (UTF-16 units). */
export const MAX_REFUSED_CLASS_LENGTH = 256

/** The relay uses these codes to invalidate a subscription it already confirmed. */
export function invalidatesConfirmedSubscribe(code: unknown): boolean {
  return code === 'resubscribe' || code === 'unsupported'
}

/** A document frame refused for the events socket's connect-time credential. */
export const SOCKET_CREDENTIAL_REFUSED = 'unauthorized'

const TELEMETRY_REFUSAL_CODES: ReadonlySet<string> = new Set<
  Exclude<AgentSyncRefusalCode, 'none' | 'other'>
>([
  SOCKET_CREDENTIAL_REFUSED,
  'not_found',
  'doc_not_found',
  'retry',
  'resubscribe',
  'unavailable',
  'overloaded',
  'error',
  'conflict',
  'forbidden',
  'too_many',
  'too_large',
  'engine_mismatch',
  'invalid_frame'
])

export type RetryableDocSubscribeRefusalTelemetryCode = AgentSyncRefusalCode

function isTelemetryRefusalCode(code: string): code is AgentSyncRefusalCode {
  return TELEMETRY_REFUSAL_CODES.has(code)
}

export function retryableDocSubscribeRefusalTelemetryCode(
  code: string | undefined
): RetryableDocSubscribeRefusalTelemetryCode {
  if (code === undefined) return 'none'
  return isTelemetryRefusalCode(code) ? code : 'other'
}

export const STALE_SCHEMA_RESEED_REQUIRED = 'stale_schema_reseed_required'
export const RESEED_CONFLICT = 'conflict'

type RetryableReseedCode = 'retry' | 'unavailable' | 'overloaded' | 'error'

const RETRYABLE_RESEED_CODES: ReadonlySet<string> =
  new Set<RetryableReseedCode>([
    'retry',
    'unavailable',
    'overloaded',
    'error'
  ] as const)

export function isRetryableReseedCode(
  code: string | undefined
): code is RetryableReseedCode {
  return code !== undefined && RETRYABLE_RESEED_CODES.has(code)
}
