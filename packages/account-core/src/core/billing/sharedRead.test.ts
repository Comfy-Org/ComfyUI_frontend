import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import type {
  BillingHttpResponse,
  BillingResult,
  BillingTransport,
} from './billingContracts'
import { readValidatedBillingResponse } from './sharedRead'

const REQUEST = { method: 'GET', route: '/billing/topup' } as const
const Body = z.object({ ok: z.literal(true) })

function answering(
  httpStatus: number,
  body: unknown,
  extra: Pick<
    BillingHttpResponse,
    'authenticationRetrySkipped' | 'authenticationNotRenewable'
  > = {},
): BillingTransport {
  const answer: BillingResult<BillingHttpResponse> = {
    status: 'ok',
    value: { httpStatus, body, header: () => null, ...extra },
  }
  return async () => answer
}

describe('readValidatedBillingResponse', () => {
  it('carries structured refusal details from the generated error contract', async () => {
    const result = await readValidatedBillingResponse(
      answering(400, {
        code: 'INVALID_AMOUNT',
        message: 'Amount is above this workspace limit.',
        details: { reason: 'above_max', field: 'amount_cents' },
      }),
      REQUEST,
      (body) => Body.safeParse(body),
    )

    expect(result).toMatchObject({
      status: 'error',
      serverCode: 'INVALID_AMOUNT',
      details: { reason: 'above_max', field: 'amount_cents' },
    })
  })

  it.for([
    { retryAfter: '2400', expected: { retryAfterSeconds: 2400 } },
    { retryAfter: 'Wed, 21 Oct 2026 07:28:00 GMT', expected: {} },
    { retryAfter: null, expected: {} },
  ])(
    'carries Retry-After $retryAfter only as whole seconds',
    async ({ retryAfter, expected }) => {
      const transport: BillingTransport = async () => ({
        status: 'ok',
        value: {
          httpStatus: 429,
          body: { code: 'TOPUP_RATE_LIMITED', message: 'limit' },
          header: (name) => (name === 'Retry-After' ? retryAfter : null),
        },
      })

      const result = await readValidatedBillingResponse(
        transport,
        REQUEST,
        (body) => Body.safeParse(body),
      )

      expect(result).toEqual({
        status: 'error',
        code: 'REQUEST_FAILED',
        httpStatus: 429,
        serverCode: 'TOPUP_RATE_LIMITED',
        serverMessage: 'limit',
        ...expected,
      })
    },
  )

  it('carries the coded server error and its message', async () => {
    const result = await readValidatedBillingResponse(
      answering(400, {
        code: 'SUBSCRIPTION_CHANGE_IN_PROGRESS',
        message: 'a subscription change is already in progress',
      }),
      REQUEST,
      (body) => Body.safeParse(body),
    )

    expect(result).toEqual({
      status: 'error',
      code: 'REQUEST_FAILED',
      httpStatus: 400,
      serverCode: 'SUBSCRIPTION_CHANGE_IN_PROGRESS',
      serverMessage: 'a subscription change is already in progress',
    })
  })

  it.for([
    { name: 'empty', message: '' },
    { name: 'whitespace', message: '  \n' },
  ])(
    'omits the server message when the error body carries a $name one',
    async ({ message }) => {
      const result = await readValidatedBillingResponse(
        answering(400, { code: 'NO_PAYMENT_METHOD', message }),
        REQUEST,
        (body) => Body.safeParse(body),
      )

      expect(result).toEqual({
        status: 'error',
        code: 'REQUEST_FAILED',
        httpStatus: 400,
        serverCode: 'NO_PAYMENT_METHOD',
      })
    },
  )

  it.for([
    {
      name: 'a 401 the transport re-minted and retried is a denial',
      extra: {},
      code: 'ACCESS_DENIED',
    },
    {
      name: 'a 401 the transport could not replay is transient',
      extra: { authenticationRetrySkipped: true as const },
      code: 'REQUEST_FAILED',
    },
    {
      name: 'a 401 on a transport with no credential to re-prove ended the session',
      extra: { authenticationNotRenewable: true as const },
      code: 'NOT_AUTHENTICATED',
    },
  ])('$name', async ({ extra, code }) => {
    const result = await readValidatedBillingResponse(
      answering(401, {}, extra),
      REQUEST,
      (body) => Body.safeParse(body),
    )

    expect(result).toEqual({ status: 'error', code, httpStatus: 401 })
  })

  it('omits the server code when the error body is not the generated contract', async () => {
    const result = await readValidatedBillingResponse(
      answering(404, { error: 'not found' }),
      REQUEST,
      (body) => Body.safeParse(body),
    )

    expect(result).toEqual({
      status: 'error',
      code: 'NOT_FOUND',
      httpStatus: 404,
    })
  })
})
