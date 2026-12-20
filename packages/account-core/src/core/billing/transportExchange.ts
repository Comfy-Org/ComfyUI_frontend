import type {
  BillingHttpResponse,
  BillingRequest,
  BillingResult,
} from './billingContracts'

export const DEFAULT_BILLING_TIMEOUT_MS = 30_000

export function startRequestBudget(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number,
) {
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (callerSignal?.aborted === true) {
    controller.abort()
  } else {
    callerSignal?.addEventListener('abort', abort, { once: true })
  }
  const timeout = setTimeout(abort, timeoutMs)
  return {
    signal: controller.signal,
    close: () => {
      clearTimeout(timeout)
      callerSignal?.removeEventListener('abort', abort)
    },
  }
}

export interface BillingExchange {
  readonly fetchImpl: typeof fetch
  readonly url: string
  readonly signal: AbortSignal
  readonly headers?: Record<string, string>
  readonly credentials?: RequestCredentials
}

export async function exchangeBillingRequest(
  request: BillingRequest,
  exchange: BillingExchange,
): Promise<BillingResult<BillingHttpResponse>> {
  const { fetchImpl, url, signal, headers, credentials } = exchange
  let response: Response
  try {
    response = await fetchImpl(url, {
      method: request.method,
      headers: {
        'Content-Type': 'application/json',
        ...(request.idempotencyKey === undefined
          ? {}
          : { 'Idempotency-Key': request.idempotencyKey }),
        ...headers,
      },
      ...(request.method === 'GET' || request.body === undefined
        ? {}
        : { body: JSON.stringify(request.body) }),
      ...(credentials === undefined ? {} : { credentials }),
      signal,
    })
  } catch {
    return { status: 'error', code: 'REQUEST_FAILED' }
  }

  return shapeResponse(response, signal)
}

async function shapeResponse(
  response: Response,
  signal: AbortSignal,
): Promise<BillingResult<BillingHttpResponse>> {
  const header = (name: string) => response.headers.get(name)
  try {
    return {
      status: 'ok',
      value: {
        httpStatus: response.status,
        body: await readJsonBodyOrUndefined(response),
        header,
      },
    }
  } catch {
    if (signal.aborted) {
      return { status: 'error', code: 'REQUEST_FAILED' }
    }
    return {
      status: 'ok',
      value: { httpStatus: response.status, body: undefined, header },
    }
  }
}

async function readJsonBodyOrUndefined(response: Response): Promise<unknown> {
  const text = await response.text()
  if (text === '') return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
