import {
  zBillingHandoffCreateRequest,
  zCreateTopupCheckoutRequest,
  zCreateTopupCheckoutResponse,
  zHostedTopupCheckout,
  zInteractiveTopupRequest,
} from '@comfyorg/ingest-types/zod'
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { z } from 'zod'

type CheckoutRequestBody = z.input<typeof zCreateTopupCheckoutRequest>
type CheckoutRequest = z.infer<typeof zCreateTopupCheckoutRequest>
type CheckoutResponseBody = z.input<typeof zCreateTopupCheckoutResponse>
type CheckoutResponse = z.infer<typeof zCreateTopupCheckoutResponse>

const MINIMUM_AMOUNT_CENTS = 500
const FORMER_FIXED_MAXIMUM_CENTS = 250_000
const ABOVE_INT64_MAXIMUM = '9223372036854775808'
const RETURN_URL = 'https://app.comfy.org/billing/return'

function checkoutResponse(
  overrides: Partial<CheckoutResponseBody> = {},
): CheckoutResponseBody {
  return {
    checkout_url: 'https://checkout.stripe.com/c/session-1',
    ...overrides,
  }
}

const INVALID_REQUESTS = [
  {
    rejected: 'an amount below the minimum',
    field: 'amount_cents',
    body: { amount_cents: MINIMUM_AMOUNT_CENTS - 1, return_url: RETURN_URL },
  },
  {
    rejected: 'an amount above the int64 maximum',
    field: 'amount_cents',
    body: { amount_cents: ABOVE_INT64_MAXIMUM, return_url: RETURN_URL },
  },
  {
    rejected: 'a return url that is not a url',
    field: 'return_url',
    body: { amount_cents: MINIMUM_AMOUNT_CENTS, return_url: 'not-a-url' },
  },
] as const satisfies readonly {
  rejected: string
  field: keyof CheckoutRequestBody
  body: Partial<Record<keyof CheckoutRequestBody, unknown>>
}[]

// Compile-time pins: a regen that moves these fails the package typecheck.

// The amount coerced to an int64 the transport never serializes.
expectTypeOf<CheckoutRequest['amount_cents']>().toEqualTypeOf<bigint>()
expectTypeOf<CheckoutResponse['checkout_url']>().toEqualTypeOf<string>()
expectTypeOf<CheckoutResponse['session_id']>().toEqualTypeOf<
  string | undefined
>()

describe('hosted topup checkout contract', () => {
  it.for([500, 501, 500_000, 1_000_100])(
    'accepts %s cents, leaving the maximum and whole dollars to the server',
    (amountCents) => {
      expect(
        zCreateTopupCheckoutRequest.safeParse({
          amount_cents: amountCents,
          return_url: RETURN_URL,
        }),
      ).toMatchObject({ success: true })
    },
  )

  it('accepts a handoff prefill above the default without authorizing a purchase', () => {
    expect(
      zBillingHandoffCreateRequest.safeParse({
        amount_cents: 500_000,
        client_version: '1.60.0',
        intent: 'top-up',
        receiver: 'billing_web',
        surface: 'local_web',
        workspace_id: 'ws-1',
      }),
    ).toMatchObject({ success: true })
  })

  it('accepts an amount above the former fixed maximum, since the server enforces the workspace maximum', () => {
    const parsed = zCreateTopupCheckoutRequest.safeParse({
      amount_cents: FORMER_FIXED_MAXIMUM_CENTS + 1,
      return_url: RETURN_URL,
    })

    expect(parsed.success && parsed.data.amount_cents).toBe(
      BigInt(FORMER_FIXED_MAXIMUM_CENTS + 1),
    )
  })

  it('coerces the JSON amount to an int64 the transport never serializes', () => {
    const parsed = zCreateTopupCheckoutRequest.safeParse({
      amount_cents: MINIMUM_AMOUNT_CENTS,
      return_url: RETURN_URL,
    })

    expect(parsed.success && parsed.data.amount_cents).toBe(
      BigInt(MINIMUM_AMOUNT_CENTS),
    )
  })

  it.for(INVALID_REQUESTS)('blames $field for $rejected', ({ field, body }) => {
    const parsed = zCreateTopupCheckoutRequest.safeParse(body)
    const paths = parsed.success
      ? []
      : parsed.error.issues.map((issue) => issue.path[0])

    expect(paths).toContain(field)
  })

  it('requires the hosted page url', () => {
    expect(
      zCreateTopupCheckoutResponse.safeParse(checkoutResponse()),
    ).toMatchObject({ success: true })
    expect(zCreateTopupCheckoutResponse.safeParse({}).success).toBe(false)
  })

  it('validates the hosted page as a url but not as https, which the command re-checks itself', () => {
    expect(
      zCreateTopupCheckoutResponse.safeParse(
        checkoutResponse({ checkout_url: 'http://host' }),
      ),
    ).toMatchObject({ success: true })
    expect(
      zCreateTopupCheckoutResponse.safeParse(
        checkoutResponse({ checkout_url: 'not-a-url' }),
      ).success,
    ).toBe(false)
  })

  it('leaves the provider session id optional, so the host correlates only when it is sent', () => {
    const parsed = zCreateTopupCheckoutResponse.safeParse(checkoutResponse())

    expect(parsed.success && parsed.data.session_id).toBeUndefined()
  })
})

describe('auto top-up settings on the topup contracts', () => {
  it.for([
    {
      route: 'hosted',
      parse: (body: object) => zCreateTopupCheckoutRequest.parse(body),
      body: { amount_cents: 5000, return_url: RETURN_URL },
    },
    {
      route: 'interactive',
      parse: (body: object) => zInteractiveTopupRequest.parse(body),
      body: { amount_cents: 5000, idempotency_key: 'key-1' },
    },
  ])('keeps the $route request settings', ({ parse, body }) => {
    const parsed = parse({
      ...body,
      auto_top_up: {
        threshold_credits: 1200,
        target_credits: 9800,
        monthly_budget_cents: 4500,
      },
    })

    expect(parsed.auto_top_up).toEqual({
      threshold_credits: 1200n,
      target_credits: 9800n,
      monthly_budget_cents: 4500n,
    })
  })

  it('keeps the accepted settings and a failed activation on the hosted read', () => {
    const parsed = zHostedTopupCheckout.parse({
      session_id: 'cs_1',
      amount_cents: 5000,
      payment_amount_cents: 5000,
      state: 'fulfilled',
      auto_top_up: {
        threshold_credits: 1200,
        target_credits: 9800,
        monthly_budget_cents: 4500,
        monthly_budget_is_default: false,
      },
      auto_top_up_activation: 'failed',
      auto_top_up_activation_reason: 'activation_error',
    })

    expect(parsed).toMatchObject({
      auto_top_up: {
        threshold_credits: 1200n,
        target_credits: 9800n,
        monthly_budget_cents: 4500n,
        monthly_budget_is_default: false,
      },
      auto_top_up_activation: 'failed',
      auto_top_up_activation_reason: 'activation_error',
    })
  })
})
