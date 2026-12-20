import { describe, expect, it } from 'vitest'

import {
  WORKSPACE_LINK_PARAM,
  readWorkspaceLink,
} from '@comfyorg/account-core/workspaceLink'

import { BILLING_INTENTS, BILLING_PRODUCTS } from './contract'
import { OPTIONAL_ENTRY_FIELDS } from './entryFields'
import { parseBillingEntry } from './entryParser'
import type { BillingEntryInput, BillingEntryUrlErrorCode } from './entryUrl'
import { buildBillingEntryUrl } from './entryUrl'

const BASE_INPUT: BillingEntryInput = {
  billingOrigin: 'https://billing.comfy.org',
  intent: 'checkout',
  product: 'platform',
  returnTo: 'platform_account',
}

function entryUrl(input: BillingEntryInput): URL {
  const result = buildBillingEntryUrl(input)
  if (result.status === 'error')
    throw new Error(`expected an entry URL, got ${result.code}`)
  return result.url
}

function errorCode(input: BillingEntryInput): BillingEntryUrlErrorCode | 'ok' {
  const result = buildBillingEntryUrl(input)
  return result.status === 'error' ? result.code : 'ok'
}

describe('buildBillingEntryUrl', () => {
  it('routes an intent under the contract version', () => {
    expect(entryUrl({ ...BASE_INPUT, intent: 'invoices' }).pathname).toBe(
      '/v1/invoices',
    )
  })

  it('keeps only the origin of a billing URL that carries a path', () => {
    expect(
      entryUrl({
        ...BASE_INPUT,
        billingOrigin: 'https://billing.comfy.org/app',
      }).href,
    ).toBe(
      'https://billing.comfy.org/v1/checkout?product=platform&return_to=platform_account',
    )
  })

  it('omits an absent optional identifier rather than writing it empty', () => {
    expect(entryUrl(BASE_INPUT).search).toBe(
      '?product=platform&return_to=platform_account',
    )
  })

  it.for([
    ['https://billing.comfy.org', 'ok'],
    ['http://localhost:5174', 'ok'],
    ['http://127.0.0.1:5174', 'ok'],
    ['http://[::1]:5174', 'ok'],
    ['http://billing.comfy.org', 'INVALID_ORIGIN'],
    ['https://user:secret@billing.comfy.org', 'INVALID_ORIGIN'],
    ['ftp://billing.comfy.org', 'INVALID_ORIGIN'],
    ['not a url', 'INVALID_ORIGIN'],
  ] as const)('reports %s as %s', ([billingOrigin, expected]) => {
    expect(errorCode({ ...BASE_INPUT, billingOrigin })).toBe(expected)
  })

  it('writes a top-up amount in whole cents', () => {
    expect(
      entryUrl({ ...BASE_INPUT, intent: 'top-up', amountCents: 1500 }).href,
    ).toBe(
      'https://billing.comfy.org/v1/top-up?product=platform&return_to=platform_account&amount_cents=1500',
    )
  })

  it.for([0, -500, 12.5, Number.NaN, 1_000_000_000])(
    'refuses the top-up amount %s',
    (amountCents) => {
      expect(errorCode({ ...BASE_INPUT, intent: 'top-up', amountCents })).toBe(
        'INVALID_AMOUNT',
      )
    },
  )

  it.for([
    [{ returnTo: 'attacker_site' }, 'UNKNOWN_RETURN_TARGET'],
    [{ plan: 'pro plan' }, 'INVALID_PLAN'],
    [{ correlationId: '../escape' }, 'INVALID_CORRELATION_ID'],
    [{ workspaceId: '' }, 'INVALID_WORKSPACE_ID'],
    [{ teamCreditStopId: '../escape' }, 'INVALID_TEAM_CREDIT_STOP_ID'],
    [{ promotionCode: 'SAVE 20' }, 'INVALID_PROMOTION_CODE'],
    [{ operationId: '../escape' }, 'INVALID_OPERATION_ID'],
    [{ purchaseId: '../escape' }, 'INVALID_PURCHASE_ID'],
  ] as const)('refuses %o with %s', ([overrides, expected]) => {
    expect(errorCode({ ...BASE_INPUT, ...overrides })).toBe(expected)
  })
})

describe('parseBillingEntry', () => {
  it.for(BILLING_INTENTS)('round-trips the %s intent', (intent) => {
    const url = entryUrl({
      ...BASE_INPUT,
      intent,
      plan: 'pro_monthly',
      correlationId: 'corr-1',
      workspaceId: 'ws_1',
      teamCreditStopId: 'stop_1',
      promotionCode: 'LAUNCH20',
      operationId: 'op_signup-1',
      purchaseId: 'tpp_0123456789abcdef',
    })

    expect(parseBillingEntry(url)).toEqual({
      status: 'ok',
      entry: {
        version: 'v1',
        intent,
        product: 'platform',
        returnTo: 'platform_account',
        plan: 'pro_monthly',
        correlationId: 'corr-1',
        workspaceId: 'ws_1',
        teamCreditStopId: 'stop_1',
        promotionCode: 'LAUNCH20',
        operationId: 'op_signup-1',
        purchaseId: 'tpp_0123456789abcdef',
      },
    })
  })

  it.for(BILLING_PRODUCTS)('round-trips the %s product', (product) => {
    const url = entryUrl({ ...BASE_INPUT, product })

    expect(parseBillingEntry(url)).toEqual({
      status: 'ok',
      entry: {
        version: 'v1',
        intent: 'checkout',
        product,
        returnTo: 'platform_account',
      },
    })
  })

  it('reads a top-up amount back as whole cents', () => {
    const url = entryUrl({
      ...BASE_INPUT,
      intent: 'top-up',
      amountCents: 2500,
      workspaceId: 'ws_1',
    })

    expect(parseBillingEntry(url)).toEqual({
      status: 'ok',
      entry: {
        version: 'v1',
        intent: 'top-up',
        product: 'platform',
        returnTo: 'platform_account',
        workspaceId: 'ws_1',
        amountCents: 2500,
      },
    })
  })

  it.for(['0', '-500', '12.5', '1e3', '0100', 'abc', '', '1000000000'])(
    'refuses the top-up amount %j',
    (amount) => {
      expect(
        parseBillingEntry(
          `/v1/top-up?product=platform&return_to=platform_account&amount_cents=${encodeURIComponent(amount)}`,
        ),
      ).toEqual({ status: 'error', code: 'INVALID_AMOUNT' })
    },
  )

  it.for([
    [{ thresholdCredits: 1055, targetCredits: 11605 }, ''],
    [
      {
        thresholdCredits: 1055,
        targetCredits: 11605,
        monthlyBudgetCents: 5000,
      },
      '&auto_top_up_monthly_budget_cents=5000',
    ],
  ] as const)(
    'round-trips the auto top-up %j beside a top-up amount',
    ([autoTopUp, budgetParam]) => {
      const url = entryUrl({
        ...BASE_INPUT,
        intent: 'top-up',
        amountCents: 2500,
        autoTopUp,
      })

      expect(url.search).toBe(
        `?product=platform&return_to=platform_account&amount_cents=2500&auto_top_up_threshold_credits=1055&auto_top_up_target_credits=11605${budgetParam}`,
      )
      expect(parseBillingEntry(url)).toMatchObject({
        status: 'ok',
        entry: { amountCents: 2500, autoTopUp },
      })
    },
  )

  it.for([
    'auto_top_up_threshold_credits=1055',
    'auto_top_up_target_credits=11605',
    'auto_top_up_monthly_budget_cents=5000',
    'auto_top_up_threshold_credits=0&auto_top_up_target_credits=11605',
    'auto_top_up_threshold_credits=1055&auto_top_up_target_credits=1e4',
    'auto_top_up_threshold_credits=1055&auto_top_up_target_credits=11605&auto_top_up_monthly_budget_cents=-1',
  ])('refuses the partial or unreadable auto top-up %s', (params) => {
    expect(
      parseBillingEntry(
        `/v1/top-up?product=platform&return_to=platform_account&amount_cents=2500&${params}`,
      ),
    ).toEqual({ status: 'error', code: 'INVALID_AUTO_TOP_UP' })
  })

  it('refuses to write an auto top-up with a count that is not whole', () => {
    expect(
      errorCode({
        ...BASE_INPUT,
        intent: 'top-up',
        amountCents: 2500,
        autoTopUp: { thresholdCredits: 10.5, targetCredits: 11605 },
      }),
    ).toBe('INVALID_AUTO_TOP_UP')
  })

  it('ignores a query parameter the contract does not name', () => {
    expect(
      parseBillingEntry(
        '/v1/pricing?product=workshop&return_to=comfyui_credits&utm_source=email',
      ),
    ).toEqual({
      status: 'ok',
      entry: {
        version: 'v1',
        intent: 'pricing',
        product: 'workshop',
        returnTo: 'comfyui_credits',
      },
    })
  })

  it.for(['SAVE 20', 'a/b', ''])(
    'keeps the link when its promo code %j is unreadable, carrying it apart from a usable code',
    (promo) => {
      const url = `/v1/checkout?product=platform&return_to=platform_account&plan=pro_monthly&workspace=ws_1&promo=${encodeURIComponent(promo)}`

      expect(parseBillingEntry(url)).toEqual({
        status: 'ok',
        entry: {
          version: 'v1',
          intent: 'checkout',
          product: 'platform',
          returnTo: 'platform_account',
          plan: 'pro_monthly',
          workspaceId: 'ws_1',
          unreadablePromotionCode: promo,
        },
      })
    },
  )

  it.for([
    [
      '/v2/checkout?product=platform&return_to=platform_account',
      'UNSUPPORTED_VERSION',
    ],
    ['nonsense', 'UNSUPPORTED_VERSION'],
    ['http://[', 'UNSUPPORTED_VERSION'],
    [
      '/v1/refunds?product=platform&return_to=platform_account',
      'UNKNOWN_INTENT',
    ],
    [
      '/v1/checkout/extra?product=platform&return_to=platform_account',
      'UNKNOWN_INTENT',
    ],
    ['/v1/checkout?return_to=platform_account', 'UNKNOWN_PRODUCT'],
    [
      '/v1/checkout?product=desktop&return_to=platform_account',
      'UNKNOWN_PRODUCT',
    ],
    ['/v1/checkout?product=platform', 'UNKNOWN_RETURN_TARGET'],
    [
      '/v1/checkout?product=platform&return_to=https://attacker.example',
      'UNKNOWN_RETURN_TARGET',
    ],
    [
      '/v1/checkout?product=platform&return_to=platform_account&plan=pro%20plan',
      'INVALID_PLAN',
    ],
    [
      '/v1/checkout?product=platform&return_to=platform_account&correlation_id=a/b',
      'INVALID_CORRELATION_ID',
    ],
    [
      '/v1/checkout?product=platform&return_to=platform_account&workspace=',
      'INVALID_WORKSPACE_ID',
    ],
    [
      '/v1/checkout?product=platform&return_to=platform_account&team_credit_stop_id=a/b',
      'INVALID_TEAM_CREDIT_STOP_ID',
    ],
  ] as const)('refuses %s with %s', ([url, expected]) => {
    expect(parseBillingEntry(url)).toEqual({ status: 'error', code: expected })
  })
})

describe('the source a product names', () => {
  it.for([
    'subscribe_to_run',
    'settings_billing_panel',
    'agent_paywall',
  ] as const)('round-trips %s beside the journey it continues', (source) => {
    const input = { ...BASE_INPUT, source, correlationId: 'journey-1' }
    const url = entryUrl(input)

    expect(url.searchParams.get('source')).toBe(source)
    expect(parseBillingEntry(url)).toEqual({
      status: 'ok',
      entry: {
        version: 'v1',
        intent: 'checkout',
        product: 'platform',
        returnTo: 'platform_account',
        correlationId: 'journey-1',
        source,
      },
    })
  })

  it.for(BILLING_INTENTS)(
    'round-trips a source beside the journey on the %s intent',
    (intent) => {
      const url = entryUrl({
        ...BASE_INPUT,
        intent,
        source: 'out_of_credits',
        correlationId: 'journey-1',
      })

      expect(parseBillingEntry(url)).toEqual({
        status: 'ok',
        entry: {
          version: 'v1',
          intent,
          product: 'platform',
          returnTo: 'platform_account',
          correlationId: 'journey-1',
          source: 'out_of_credits',
        },
      })
    },
  )

  it('round-trips a source and the journey beside a top-up amount', () => {
    const url = entryUrl({
      ...BASE_INPUT,
      intent: 'top-up',
      amountCents: 2500,
      source: 'out_of_credits',
      correlationId: 'journey-1',
    })

    expect(url.searchParams.get('source')).toBe('out_of_credits')
    expect(url.searchParams.get('amount_cents')).toBe('2500')
    expect(parseBillingEntry(url)).toEqual({
      status: 'ok',
      entry: {
        version: 'v1',
        intent: 'top-up',
        product: 'platform',
        returnTo: 'platform_account',
        correlationId: 'journey-1',
        amountCents: 2500,
        source: 'out_of_credits',
      },
    })
  })

  it('keeps a top-up link and its amount when the source is outside the shared list', () => {
    const url =
      '/v1/top-up?product=platform&return_to=platform_account&amount_cents=2500&source=newsletter'

    expect(parseBillingEntry(url)).toEqual({
      status: 'ok',
      entry: {
        version: 'v1',
        intent: 'top-up',
        product: 'platform',
        returnTo: 'platform_account',
        amountCents: 2500,
      },
    })
  })

  const UNREADABLE_SOURCES = [
    ['a value outside the shared list', 'newsletter'],
    ['a URL', 'https://attacker.example/steal?card=4242'],
    ['free text', 'jane@example.com paid with 4242'],
    ['an empty value', ''],
    ['an inherited property name', 'constructor'],
    ['a listed value in the wrong case', 'Agent_Paywall'],
  ] as const

  it.for(UNREADABLE_SOURCES)(
    'leaves %s off the link it builds',
    ([, source]) => {
      const input = { ...BASE_INPUT, source }

      expect(entryUrl(input).search).toBe(
        '?product=platform&return_to=platform_account',
      )
    },
  )

  it.for(UNREADABLE_SOURCES)(
    'keeps a link that arrives with %s and reads no source from it',
    ([, source]) => {
      const url = `/v1/checkout?product=platform&return_to=platform_account&source=${encodeURIComponent(source)}`

      expect(parseBillingEntry(url)).toEqual({
        status: 'ok',
        entry: {
          version: 'v1',
          intent: 'checkout',
          product: 'platform',
          returnTo: 'platform_account',
        },
      })
    },
  )
})

describe('the workspace query parameter', () => {
  it('is the same name the auth SDK reads and writes', () => {
    const workspaceField = OPTIONAL_ENTRY_FIELDS.find(
      (field) => field.key === 'workspaceId',
    )
    expect(workspaceField?.param).toBe(WORKSPACE_LINK_PARAM)
  })

  it('agrees with the auth SDK that an empty value is rejected, not absent', () => {
    const url =
      '/v1/checkout?product=platform&return_to=platform_account&workspace='

    expect(parseBillingEntry(url)).toEqual({
      status: 'error',
      code: 'INVALID_WORKSPACE_ID',
    })
    expect(readWorkspaceLink(url)).toEqual({ status: 'invalid' })
  })
})
