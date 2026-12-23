import type { ErrorResponse } from '@comfyorg/ingest-types'

import type { SessionClient } from '#/core/session'

export type BillingSession = Pick<
  SessionClient,
  'getSnapshot' | 'subscribe' | 'ensureFresh' | 'remint'
>

export type BillingErrorCode =
  | 'NOT_AUTHENTICATED'
  | 'ACCESS_DENIED'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'SUPERSEDED'
  | 'REQUEST_FAILED'
  | 'MALFORMED_RESPONSE'
  | 'OPERATION_ALREADY_PENDING'

declare const billingServerCodeBrand: unique symbol

export type BillingServerCode = string & {
  readonly [billingServerCodeBrand]: true
}

export type BillingFailure = {
  readonly status: 'error'
  readonly code: BillingErrorCode
  readonly httpStatus?: number
  readonly serverCode?: BillingServerCode
  readonly serverMessage?: string
  readonly details?: ErrorResponse['details']
  readonly retryAfterSeconds?: number
}

export function matchesServerCode(
  failure: Pick<BillingFailure, 'serverCode'>,
  code: string,
): boolean {
  return failure.serverCode === code
}

export const PURCHASE_REFUSAL_SERVER_CODES: readonly string[] = [
  'TOPUP_RATE_LIMITED',
  'TOPUP_PURCHASES_PAUSED',
]

export function isPurchaseRefusal(
  failure: Pick<BillingFailure, 'serverCode'>,
): boolean {
  return PURCHASE_REFUSAL_SERVER_CODES.some((code) =>
    matchesServerCode(failure, code),
  )
}

export function isPreviousOperationFailed(
  failure: Pick<BillingFailure, 'serverCode'>,
): boolean {
  return matchesServerCode(failure, 'PREVIOUS_OPERATION_FAILED')
}

export function unwrapServerCode(code: BillingServerCode): string {
  return code
}

export type BillingResult<T> =
  | { readonly status: 'ok'; readonly value: T }
  | BillingFailure

interface BillingRequestBase {
  readonly route: string
  readonly idempotencyKey?: string
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

export type BillingRequest = BillingRequestBase &
  (
    | { readonly method: 'GET'; readonly body?: never }
    | { readonly method: 'POST' | 'PUT'; readonly body?: unknown }
  )

export interface BillingHttpResponse {
  readonly httpStatus: number
  readonly body: unknown
  readonly authenticationRetrySkipped?: true
  readonly authenticationNotRenewable?: true
  readonly header: (name: string) => string | null
}

export type BillingTransport = (
  request: BillingRequest,
) => Promise<BillingResult<BillingHttpResponse>>
