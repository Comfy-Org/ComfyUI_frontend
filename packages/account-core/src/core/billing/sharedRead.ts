import type {
  BillingHttpResponse,
  BillingRequest,
  BillingResult,
  BillingTransport,
} from './billingContracts'
import type { BillingScopeContext } from './billingScope'
import { sameBillingScope } from './billingScope'
import {
  readBillingErrorCode,
  readBillingErrorDetails,
  readBillingErrorMessage,
} from './billingErrorBody'
import { codeForHttpStatus } from './httpStatus'

const ABANDONED = {
  status: 'error',
  code: 'REQUEST_FAILED',
} as const satisfies BillingResult<never>

export type ParsedBillingBody<T> =
  | { readonly success: true; readonly data: T }
  | { readonly success: false }

export interface ValidatedBillingResponse<T> {
  readonly data: T
  readonly body: unknown
  readonly httpStatus: number
}

export function matchesScopedRead<
  T extends { readonly context: BillingScopeContext },
>(read: T | undefined, context: BillingScopeContext): read is T {
  return (
    read !== undefined &&
    read.context.generation === context.generation &&
    sameBillingScope(read.context.scope, context.scope)
  )
}

function readRetryAfterSeconds(
  response: Pick<BillingHttpResponse, 'header'>,
): number | undefined {
  const value = response.header('Retry-After')?.trim()
  return value && /^\d+$/.test(value) ? Number(value) : undefined
}

export async function readValidatedBillingResponse<T>(
  transport: BillingTransport,
  request: BillingRequest,
  parse: (body: unknown) => ParsedBillingBody<T>,
): Promise<BillingResult<ValidatedBillingResponse<T>>> {
  const response = await transport(request)
  if (response.status === 'error') return response

  const { httpStatus, body } = response.value
  if (httpStatus < 200 || httpStatus >= 300) {
    const serverCode = readBillingErrorCode(body)
    const serverMessage = readBillingErrorMessage(body)
    const details = readBillingErrorDetails(body)
    const retryAfterSeconds = readRetryAfterSeconds(response.value)
    return {
      status: 'error',
      code: codeForHttpStatus(response.value),
      httpStatus,
      ...(serverCode === undefined ? {} : { serverCode }),
      ...(serverMessage === undefined ? {} : { serverMessage }),
      ...(details === undefined ? {} : { details }),
      ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
    }
  }

  const parsed = parse(body)
  if (!parsed.success) {
    return { status: 'error', code: 'MALFORMED_RESPONSE', httpStatus }
  }

  return { status: 'ok', value: { data: parsed.data, body, httpStatus } }
}

export function releaseOnAbort<T>(
  shared: Promise<BillingResult<T>>,
  signal: AbortSignal | undefined,
): Promise<BillingResult<T>> {
  if (signal === undefined) return shared.catch(() => ABANDONED)
  if (signal.aborted) {
    void shared.catch(() => {})
    return Promise.resolve(ABANDONED)
  }

  return new Promise<BillingResult<T>>((resolve) => {
    const onAbort = () => resolve(ABANDONED)
    signal.addEventListener('abort', onAbort, { once: true })
    shared.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      () => {
        signal.removeEventListener('abort', onAbort)
        resolve(ABANDONED)
      },
    )
  })
}
