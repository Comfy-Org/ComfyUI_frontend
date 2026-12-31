import { describe, expect, it } from 'vitest'

import {
  isAccountPreconditionCatalogId,
  preconditionForCatalogId,
  promptErrorHasLockedCredits,
  budgetCapRefusalMessage,
  isBudgetCheckUnavailable,
  ownerBudgetRefusal,
  retryAfterSeconds,
  promptErrorNeedsGoogleSignIn,
  promptRefusalPrecondition,
  servedRunRefusal,
  withRefusalReason,
  resolveAccountPrecondition,
} from './accountPreconditionRouting'
import {
  EXECUTION_FAILED_CATALOG_ID,
  INSUFFICIENT_CREDITS_CATALOG_ID,
  SIGN_IN_REQUIRED_CATALOG_ID,
  SUBSCRIPTION_REQUIRED_CATALOG_ID,
  SUBSCRIPTION_UPGRADE_REQUIRED_CATALOG_ID,
  WORKSPACE_INSUFFICIENT_CREDITS_CATALOG_ID,
} from './catalogIds'

describe('resolveAccountPrecondition', () => {
  it('classifies a sign-in error', () => {
    expect(
      resolveAccountPrecondition({
        exceptionType: 'RuntimeError',
        exceptionMessage: 'Unauthorized: Please login first to use this node.',
      }),
    ).toBe('sign_in')
  })

  it('classifies an inactive-subscription error', () => {
    expect(
      resolveAccountPrecondition({
        exceptionType: 'InactiveSubscriptionError',
        exceptionMessage:
          'User has no active subscription. Please subscribe to a plan to continue.',
      }),
    ).toBe('subscription')
  })

  it('classifies the queue paywall (PAYMENT_REQUIRED) as a subscription precondition', () => {
    expect(
      resolveAccountPrecondition({
        exceptionType: 'PAYMENT_REQUIRED',
        exceptionMessage: 'Subscription required to queue workflows',
      }),
    ).toBe('subscription')
  })

  it('keeps the retryable FREE_TIER_UNAVAILABLE 429 out of the subscription route', () => {
    expect(
      resolveAccountPrecondition({
        exceptionType: 'FREE_TIER_UNAVAILABLE',
        exceptionMessage: 'Subscription required to queue workflows',
      }),
    ).toBeUndefined()
  })

  it.for([
    'CLOUD_SUBSCRIPTION_REQUIRED',
    'FREE_TIER_EXHAUSTED',
    'PARTNER_NODE_PAYMENT_REQUIRED',
    'MODEL_PAYMENT_REQUIRED',
  ])(
    'prefers the ExecutePrompt %s type over a conflicting credit message',
    (exceptionType) => {
      expect(
        resolveAccountPrecondition({
          exceptionType,
          exceptionMessage:
            'Payment Required: Please add credits to your account to use this node.',
        }),
      ).toBe('subscription')
    },
  )

  it('classifies a subscription-upgrade error as a subscription precondition', () => {
    expect(
      resolveAccountPrecondition({
        exceptionType: 'RuntimeError',
        exceptionMessage:
          'the following private models require a subscription upgrade: flux-pro',
      }),
    ).toBe('subscription')
  })

  it('classifies an account credit error', () => {
    expect(
      resolveAccountPrecondition({
        exceptionType: 'InsufficientFundsError',
        exceptionMessage:
          'Payment Required: Please add credits to your account to use this node.',
      }),
    ).toBe('credits')
  })

  it('classifies a workspace credit error', () => {
    expect(
      resolveAccountPrecondition({
        exceptionType: 'RuntimeError',
        exceptionMessage:
          'Payment Required: Please add credits to your workspace to continue.',
      }),
    ).toBe('credits')
  })

  it('classifies the submit-time 402 body by its insufficient_credits type regardless of message', () => {
    expect(
      resolveAccountPrecondition({
        exceptionType: 'insufficient_credits',
        exceptionMessage: 'Workspace balance exhausted',
      }),
    ).toBe('credits')
  })

  it('classifies the team submit-time 429 (PAYMENT_REQUIRED / insufficient credits) as a credits precondition', () => {
    expect(
      resolveAccountPrecondition({
        exceptionType: 'PAYMENT_REQUIRED',
        exceptionMessage: 'Insufficient credits to queue workflows',
      }),
    ).toBe('credits')
  })

  it('keeps the team submit-time 429 for an inactive subscription on the subscription precondition', () => {
    expect(
      resolveAccountPrecondition({
        exceptionType: 'PAYMENT_REQUIRED',
        exceptionMessage: 'Subscription required to queue workflows',
      }),
    ).toBe('subscription')
  })

  it.for([
    {
      message:
        'Payment Required: This session is set to bill your personal account, which is out of credits.',
      expected: 'personal_wallet_session',
    },
    {
      message:
        'Payment Required: This API key bills your personal account, which is out of credits.',
      expected: 'personal_wallet_api_key',
    },
  ])('routes a personal-wallet 402 to $expected', ({ message, expected }) => {
    expect(
      resolveAccountPrecondition({
        exceptionType: 'RuntimeError',
        exceptionMessage: message,
      }),
    ).toBe(expected)
  })

  it('returns undefined for an ordinary workflow error', () => {
    expect(
      resolveAccountPrecondition({
        exceptionType: 'RuntimeError',
        exceptionMessage: 'CUDA out of memory',
      }),
    ).toBeUndefined()
  })
})

describe('preconditionForCatalogId / isAccountPreconditionCatalogId', () => {
  it('maps every precondition catalog id', () => {
    expect(preconditionForCatalogId(SIGN_IN_REQUIRED_CATALOG_ID)).toBe(
      'sign_in',
    )
    expect(preconditionForCatalogId(SUBSCRIPTION_REQUIRED_CATALOG_ID)).toBe(
      'subscription',
    )
    expect(
      preconditionForCatalogId(SUBSCRIPTION_UPGRADE_REQUIRED_CATALOG_ID),
    ).toBe('subscription')
    expect(preconditionForCatalogId(INSUFFICIENT_CREDITS_CATALOG_ID)).toBe(
      'credits',
    )
    expect(
      preconditionForCatalogId(WORKSPACE_INSUFFICIENT_CREDITS_CATALOG_ID),
    ).toBe('credits')
  })

  it('does not treat a workflow error catalog id as a precondition', () => {
    expect(
      preconditionForCatalogId(EXECUTION_FAILED_CATALOG_ID),
    ).toBeUndefined()
    expect(isAccountPreconditionCatalogId(EXECUTION_FAILED_CATALOG_ID)).toBe(
      false,
    )
    expect(isAccountPreconditionCatalogId(undefined)).toBe(false)
  })
})

describe('promptErrorNeedsGoogleSignIn', () => {
  it('is true only for the google_sign_in_required reason', () => {
    expect(
      promptErrorNeedsGoogleSignIn({
        type: 'CLOUD_SUBSCRIPTION_REQUIRED',
        reason: 'google_sign_in_required',
      }),
    ).toBe(true)
    expect(
      promptErrorNeedsGoogleSignIn({ type: 'CLOUD_SUBSCRIPTION_REQUIRED' }),
    ).toBe(false)
    expect(
      promptErrorNeedsGoogleSignIn({ reason: 'subscription_inactive' }),
    ).toBe(false)
    expect(promptErrorNeedsGoogleSignIn('google_sign_in_required')).toBe(false)
    expect(promptErrorNeedsGoogleSignIn(null)).toBe(false)
  })
})

describe('promptErrorHasLockedCredits', () => {
  it('is true only when the refusal says the credits are locked', () => {
    expect(
      promptErrorHasLockedCredits({
        type: 'CLOUD_SUBSCRIPTION_REQUIRED',
        credits_locked: true,
      }),
    ).toBe(true)
    expect(
      promptErrorHasLockedCredits({
        type: 'CLOUD_SUBSCRIPTION_REQUIRED',
        credits_locked: false,
      }),
    ).toBe(false)
    expect(promptErrorHasLockedCredits({ type: 'FREE_TIER_EXHAUSTED' })).toBe(
      false,
    )
    expect(promptErrorHasLockedCredits('a plain string error')).toBe(false)
    expect(promptErrorHasLockedCredits(null)).toBe(false)
  })
})

describe('promptRefusalPrecondition', () => {
  it.for([
    ['subscription_inactive', 'subscription'],
    ['no_funds', 'credits'],
  ] as const)(
    'routes the served reason %s to the %s precondition',
    ([reason, precondition]) => {
      expect(
        promptRefusalPrecondition({
          type: 'PAYMENT_REQUIRED',
          message: 'Subscription or credits required to queue workflows',
          reason,
        }),
      ).toBe(precondition)
    },
  )

  it.for([
    [{ type: 'PAYMENT_REQUIRED', reason: 'manual_block' }],
    [{ type: 'PAYMENT_REQUIRED', reason: 7 }],
    [{ type: 'PAYMENT_REQUIRED' }],
    ['a plain string error'],
    [null],
  ])('names no precondition for %o', ([error]) => {
    expect(promptRefusalPrecondition(error)).toBeUndefined()
  })
})

describe('withRefusalReason', () => {
  const promptError = {
    type: 'PAYMENT_REQUIRED',
    message: 'Subscription or credits required to queue workflows',
    details: '',
  }

  it('carries the reason Cloud served onto the prompt error', () => {
    expect(
      withRefusalReason(promptError, {
        ...promptError,
        reason: 'manual_block',
      }),
    ).toEqual({ ...promptError, reason: 'manual_block' })
  })

  it.for([
    [{ type: 'PAYMENT_REQUIRED', reason: 7 }],
    [{ type: 'PAYMENT_REQUIRED' }],
    ['a plain string error'],
    [undefined],
  ])('leaves the prompt error as it is for %o', ([served]) => {
    expect(withRefusalReason(promptError, served)).toEqual(promptError)
  })
})

describe('servedRunRefusal', () => {
  const capRefusal = (
    deniedReason: string,
    budget: Record<string, unknown> = {
      scope_kind: 'workspace',
      resets_at: '2026-12-01T00:00:00Z',
      set_by: 'u1',
    },
  ) => ({
    error_type: 'budget_exceeded',
    denied_reason: deniedReason,
    error: {
      type: 'PAYMENT_REQUIRED',
      reason: 'budget_exceeded',
      message: 'A workspace budget has been reached.',
    },
    budget,
  })
  const readBudgetCaps = (response: unknown) =>
    budgetCapRefusalMessage(
      withRefusalReason(
        { type: 'PAYMENT_REQUIRED', message: '', details: '' },
        servedRunRefusal(response, { readsBudgetCaps: true }),
      ),
    )

  it.for([
    [
      'workspace_cap_exceeded',
      'subscription.plansLink.budgetRefused.workspace',
    ],
    ['user_cap_exceeded', 'subscription.plansLink.budgetRefused.user'],
    ['api_key_cap_exceeded', 'subscription.plansLink.budgetRefused.apiKey'],
  ] as const)(
    'names the %s sentence and its reset date',
    ([deniedReason, key]) => {
      expect(readBudgetCaps(capRefusal(deniedReason))).toEqual({
        key,
        resetsAt: '2026-12-01T00:00:00Z',
      })
    },
  )

  it('names the deployment sentence without a reset date', () => {
    expect(readBudgetCaps(capRefusal('deployment_cap_exceeded'))).toEqual({
      key: 'subscription.plansLink.budgetRefused.deployment',
    })
  })

  it('drops the reset date from the sentence when the budget has none', () => {
    expect(
      readBudgetCaps(
        capRefusal('workspace_cap_exceeded', { scope_kind: 'workspace' }),
      ),
    ).toEqual({ key: 'subscription.plansLink.budgetRefused.workspaceNoDate' })
  })

  it('keeps the served error when budget caps are not read', () => {
    expect(
      servedRunRefusal(capRefusal('workspace_cap_exceeded'), {
        readsBudgetCaps: false,
      }),
    ).toEqual(capRefusal('workspace_cap_exceeded').error)
  })

  it('serves no budget sentence for a cap reason it does not know', () => {
    expect(readBudgetCaps(capRefusal('project_cap_exceeded'))).toBeUndefined()
  })

  it('passes a refusal that is not a hard cap through unchanged', () => {
    const noFunds = {
      error: { type: 'PAYMENT_REQUIRED', reason: 'no_funds' },
    }
    expect(
      promptRefusalPrecondition(
        servedRunRefusal(noFunds, { readsBudgetCaps: true }),
      ),
    ).toBe('credits')
  })

  it.for([
    [null],
    ['a plain string body'],
    [{ error_type: 'budget_exceeded' }],
  ])('serves no budget sentence for %o', ([response]) => {
    expect(readBudgetCaps(response)).toBeUndefined()
  })
})

describe('ownerBudgetRefusal', () => {
  const ownerBudget = (scopeKind: string, spent: number, limit: number) => ({
    scope_kind: scopeKind,
    resets_at: '2026-12-15T12:00:00Z',
    set_by: 'u1',
    spent_credits: spent,
    limit_credits: limit,
  })
  const ownerRefusal = (overrides: Record<string, unknown> = {}) => ({
    error_type: 'budget_exceeded',
    denied_reason: 'workspace_cap_exceeded',
    error: { type: 'PAYMENT_REQUIRED', reason: 'budget_exceeded' },
    budget: ownerBudget('workspace', 5000, 5000),
    blocking_budgets: [
      ownerBudget('workspace', 5000, 5000),
      ownerBudget('member', 1200, 1000),
      ownerBudget('api_key', 300, 250),
    ],
    ...overrides,
  })

  it('reads the deciding budget and the other budgets at their limit as served', () => {
    expect(ownerBudgetRefusal(ownerRefusal())).toEqual({
      reason: 'workspace_cap_exceeded',
      cap: 'workspace',
      scopeKind: 'workspace',
      spentCredits: 5000,
      limitCredits: 5000,
      resetsAt: '2026-12-15T12:00:00Z',
      otherBudgets: [
        { scopeKind: 'member', spentCredits: 1200, limitCredits: 1000 },
        { scopeKind: 'api_key', spentCredits: 300, limitCredits: 250 },
      ],
    })
  })

  it('lists no other budgets when only the deciding one is served', () => {
    expect(
      ownerBudgetRefusal(ownerRefusal({ blocking_budgets: undefined }))
        ?.otherBudgets,
    ).toEqual([])
  })

  it('skips another budget served without its amounts', () => {
    expect(
      ownerBudgetRefusal(
        ownerRefusal({
          blocking_budgets: [
            ownerBudget('workspace', 5000, 5000),
            { scope_kind: 'member', resets_at: '2026-12-15T12:00:00Z' },
          ],
        }),
      )?.otherBudgets,
    ).toEqual([])
  })

  it.for([
    [
      'a member refusal without amounts',
      {
        budget: {
          scope_kind: 'workspace',
          resets_at: '2026-12-15T12:00:00Z',
          set_by: 'u1',
        },
      },
    ],
    ['a refusal that is not a hard cap', { error_type: undefined }],
    [
      'a cap reason it does not know',
      { denied_reason: 'project_cap_exceeded' },
    ],
    [
      'a budget without a reset date',
      {
        budget: { scope_kind: 'workspace', spent_credits: 1, limit_credits: 1 },
      },
    ],
  ] as const)('reads no Owner refusal from %s', ([, overrides]) => {
    expect(ownerBudgetRefusal(ownerRefusal(overrides))).toBeUndefined()
  })
})

describe('isBudgetCheckUnavailable', () => {
  it.for([
    [{ error_type: 'budget_check_unavailable', denied_reason: 'x' }, true],
    [{ error_type: 'budget_exceeded' }, false],
    [null, false],
  ] as const)('reads %o as an outage: %s', ([response, outage]) => {
    expect(isBudgetCheckUnavailable(response)).toBe(outage)
  })
})

describe('retryAfterSeconds', () => {
  const now = Date.parse('2026-12-01T12:00:00Z')

  it.for([
    ['1', 1],
    ['0', 0],
    ['Tue, 01 Dec 2026 12:00:05 GMT', 5],
    ['Tue, 01 Dec 2026 11:59:00 GMT', 0],
    ['soon', 0],
    [undefined, 0],
  ] as const)('waits for Retry-After %s: %i seconds', ([header, seconds]) => {
    expect(retryAfterSeconds(header, now)).toBe(seconds)
  })
})
