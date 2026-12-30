import type { CreateTopupResponse } from '@comfyorg/billing-core'
import type { BillingSdk } from '@comfyorg/billing-core/sdk'
import type { TopupAutoTopUpSettings } from '@comfyorg/ingest-types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { stubAccountIdentityPort } from '@/platform/auth/__tests__/stubAccountIdentityPort'
import { billingApi } from '@/platform/billing/api/billingApi'
import { billingOperation } from '@/platform/billing/composables/billingOperationTestUtils'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useTopupOperation } from '@/platform/billing/composables/useTopupOperation'
import {
  fakeBillingSdk,
  pendingTopup,
  serverCode,
  settledTopup,
} from '@/platform/billing/sdk/billingSdkTestUtils'
import type { HostedCheckoutSession } from '@/platform/billing/sdk/topupOperationView'
import { useBillingOperationStore } from '@/platform/billing/stores/billingOperationStore'
import {
  ingestApiClient,
  setIngestApiAuth,
} from '@/platform/remote/ingest/ingestApi'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'

vi.mock(import('firebase/auth'))

const flagState = vi.hoisted(() => ({
  billingSdkRailEnabled: false,
}))
vi.mock<unknown>(import('@/composables/useFeatureFlags'), () => ({
  useFeatureFlags: () => ({
    flags: {
      get billingSdkRailEnabled() {
        return flagState.billingSdkRailEnabled
      },
    },
  }),
}))

vi.mock(import('@/platform/billing/composables/useBillingContext'))

vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))

vi.mock(import('@comfyorg/telemetry'))

const mockCreateBillingSdk = vi.hoisted(() => vi.fn<() => BillingSdk>())
vi.mock(import('@comfyorg/billing-core/sdk'), () => ({
  createBillingSdk: mockCreateBillingSdk,
}))

let harness: ReturnType<typeof fakeBillingSdk>

beforeEach(() => {
  stubAccountIdentityPort()
  const billingContext = useBillingContext()
  vi.mocked(useBillingContext).mockReturnValue(billingContext)
  harness = fakeBillingSdk()
  mockCreateBillingSdk.mockReturnValue(harness.sdk)
})

describe('useTopupOperation', () => {
  it('reads the poller while the SDK flag is off', () => {
    flagState.billingSdkRailEnabled = false
    const store = useBillingOperationStore()
    Object.assign(store, {
      topupActionOperation: billingOperation({
        type: 'topup',
        opId: 'op-poller',
      }),
    })

    const view = useTopupOperation()

    expect(view.topupOperation.value?.opId).toBe('op-poller')
    expect(mockCreateBillingSdk).not.toHaveBeenCalled()
  })

  it('reads the SDK while the flag is on', async () => {
    flagState.billingSdkRailEnabled = true
    const store = useBillingOperationStore()
    Object.assign(store, {
      topupActionOperation: billingOperation({
        type: 'topup',
        opId: 'op-poller',
      }),
    })

    const view = useTopupOperation()
    harness.publish(pendingTopup({ actionUrl: 'https://verify.example/op-1' }))

    expect(view.topupOperation.value?.opId).toBe('op-1')
  })

  it.for([false, true])(
    'preserves a tax refusal at quote and purchase with SDK %s',
    async (enabled) => {
      flagState.billingSdkRailEnabled = enabled
      const code = 'TOPUP_TAX_CLASSIFICATION_REQUIRED'
      const failure = {
        status: 'error',
        code: 'REQUEST_FAILED',
        httpStatus: 400,
        serverCode: serverCode(code),
      } as const
      vi.mocked(harness.sdk.topup.quoteTopup).mockResolvedValueOnce(failure)
      vi.mocked(harness.sdk.topup.createTopupPurchase).mockResolvedValueOnce(
        failure,
      )
      const error = new WorkspaceApiError('refused', 400, code)
      vi.spyOn(billingApi, 'quoteTopup').mockRejectedValueOnce(error)
      vi.spyOn(billingApi, 'createTopupPurchase').mockRejectedValueOnce(error)
      const view = useTopupOperation()
      const signal = new AbortController().signal
      const refusal = {
        status: 'error',
        refusal: { kind: 'tax_classification_required' },
      }

      await expect(view.quoteTopup(2000, signal)).resolves.toStrictEqual(
        refusal,
      )
      await expect(
        view.openTopupPurchase(2000, signal, undefined),
      ).resolves.toStrictEqual(refusal)
    },
  )

  it('keeps an ordinary legacy purchase failure eligible for fallback', async () => {
    flagState.billingSdkRailEnabled = false
    vi.spyOn(billingApi, 'createTopupPurchase').mockRejectedValueOnce(
      new WorkspaceApiError('unavailable', 503, 'REQUEST_FAILED'),
    )
    await expect(
      useTopupOperation().openTopupPurchase(
        2000,
        new AbortController().signal,
        undefined,
      ),
    ).resolves.toBeUndefined()
  })

  it('quotes on the legacy rail and reads a failure as no quote', async () => {
    flagState.billingSdkRailEnabled = false
    const signal = new AbortController().signal
    vi.spyOn(billingApi, 'quoteTopup')
      .mockResolvedValueOnce({
        amount_cents: 5000,
        credits: 10550,
        expires_at: '2027-11-02',
        hosted_checkout_required: true,
      })
      .mockRejectedValueOnce(new WorkspaceApiError('down', 503))
    const view = useTopupOperation()

    await expect(view.quoteTopup(5000, signal)).resolves.toStrictEqual({
      credits: 10550,
      paymentConfigured: false,
      hostedCheckoutRequired: true,
    })
    await expect(view.quoteTopup(5000, signal)).resolves.toBeNull()
  })

  it('quotes on the SDK rail and reads a failure as no quote', async () => {
    flagState.billingSdkRailEnabled = true
    const signal = new AbortController().signal
    vi.mocked(harness.sdk.topup.quoteTopup)
      .mockResolvedValueOnce({
        status: 'ok',
        value: {
          amountCents: 5000,
          credits: 10550,
          expiresAt: '2027-11-02',
          paymentMethodConfigurationId: 'pmc_topup',
          hostedCheckoutRequired: true,
        },
      })
      .mockResolvedValueOnce({ status: 'error', code: 'REQUEST_FAILED' })
    const view = useTopupOperation()

    await expect(view.quoteTopup(5000, signal)).resolves.toStrictEqual({
      credits: 10550,
      paymentConfigured: true,
      hostedCheckoutRequired: true,
    })
    await expect(view.quoteTopup(5000, signal)).resolves.toBeNull()
  })

  it.for([false, true])(
    'projects only the purchase ID and availability of consent with SDK %s',
    async (enabled) => {
      flagState.billingSdkRailEnabled = enabled
      vi.spyOn(billingApi, 'createTopupPurchase').mockResolvedValue({
        purchase_id: 'tpp_1',
        amount_cents: 5000,
        status: 'open',
        expires_at: '2027-11-02T00:00:00Z',
        auto_top_up_consent_token: 'secret',
      })
      vi.mocked(harness.sdk.topup.createTopupPurchase).mockResolvedValue({
        status: 'ok',
        value: {
          purchaseId: 'tpp_1',
          amountCents: 5000,
          status: 'open',
          autoTopUpConsentToken: 'secret',
        },
      })
      const view = useTopupOperation()
      await expect(
        view.openTopupPurchase(5000, new AbortController().signal, {
          threshold_credits: 1000,
          target_credits: 11550,
        }),
      ).resolves.toStrictEqual({ purchaseId: 'tpp_1', offersEnrollment: true })
    },
  )

  it.for([false, true])(
    'reads enrollment from the paid purchase without leaking the token with SDK %s',
    async (enabled) => {
      flagState.billingSdkRailEnabled = enabled
      const settings = { threshold_credits: 1000, target_credits: 11550 }
      vi.spyOn(billingApi, 'getTopupPurchase').mockResolvedValue({
        purchase_id: 'tpp_1',
        status: 'paid',
        amount_cents: 5000,
        expires_at: '2027-11-02T00:00:00Z',
        auto_top_up: settings,
        effective_monthly_budget_cents: 8000,
        auto_top_up_activation: 'failed',
        auto_top_up_activation_reason: 'consent_changed',
        auto_top_up_consent_token: 'secret',
      })
      const outcome = {
        status: 'paid',
        autoTopUp: settings,
        effectiveMonthlyBudgetCents: 8000,
        autoTopUpActivation: 'failed',
        autoTopUpActivationReason: 'consent_changed',
      } as const
      vi.mocked(harness.sdk.topup.readTopupPurchase).mockResolvedValue({
        status: 'ok',
        value: {
          ...outcome,
          purchaseId: 'tpp_1',
          amountCents: 5000,
          autoTopUpConsentToken: 'secret',
        },
      })
      await expect(
        useTopupOperation().readTopupPurchaseReceipt(
          'tpp_1',
          new AbortController().signal,
        ),
      ).resolves.toStrictEqual(outcome)
    },
  )

  it.for([false, true])(
    'reads payment and expiry only for the matching purchase with SDK %s',
    async (enabled) => {
      flagState.billingSdkRailEnabled = enabled
      const { readTopupPurchaseReceipt } = useTopupOperation()
      const signal = new AbortController().signal
      for (const [purchaseId, status, expected] of [
        ['other', 'expired', undefined],
        ['other', 'paid', undefined],
        ['tpp_1', 'processing', 'processing'],
        ['tpp_1', 'paid', 'paid'],
        ['tpp_1', 'expired', 'expired'],
      ] as const) {
        vi.spyOn(billingApi, 'getTopupPurchase').mockResolvedValue({
          purchase_id: purchaseId,
          status,
          amount_cents: 5000,
          expires_at: '2026-01-01T00:00:00Z',
        })
        vi.mocked(harness.sdk.topup.readTopupPurchase).mockResolvedValue({
          status: 'ok',
          value: { purchaseId, status, amountCents: 5000 },
        })
        const receipt = await readTopupPurchaseReceipt('tpp_1', signal)
        expect(receipt?.status).toBe(expected)
      }
      vi.mocked(billingApi.getTopupPurchase).mockRejectedValue(
        new Error('offline'),
      )
      vi.mocked(harness.sdk.topup.readTopupPurchase).mockResolvedValue({
        status: 'error',
        code: 'REQUEST_FAILED',
      })
      await expect(
        readTopupPurchaseReceipt('tpp_1', signal),
      ).resolves.toBeUndefined()
    },
  )

  it.for([
    { rail: 'legacy', served: true },
    { rail: 'legacy', served: false },
    { rail: 'legacy', served: undefined },
    { rail: 'SDK', served: true },
    { rail: 'SDK', served: false },
    { rail: 'SDK', served: undefined },
  ] as const)(
    'passes the $rail rail hosted checkout fact $served as served',
    async ({ rail, served }) => {
      flagState.billingSdkRailEnabled = rail === 'SDK'
      vi.spyOn(billingApi, 'quoteTopup').mockResolvedValueOnce({
        amount_cents: 2000,
        credits: 4220,
        expires_at: '2027-11-02',
        ...(served === undefined ? {} : { hosted_checkout_required: served }),
      })
      vi.mocked(harness.sdk.topup.quoteTopup).mockResolvedValueOnce({
        status: 'ok',
        value: {
          amountCents: 2000,
          credits: 4220,
          expiresAt: '2027-11-02',
          ...(served === undefined ? {} : { hostedCheckoutRequired: served }),
        },
      })

      await expect(
        useTopupOperation().quoteTopup(2000, new AbortController().signal),
      ).resolves.toStrictEqual({
        credits: 4220,
        paymentConfigured: false,
        ...(served === undefined ? {} : { hostedCheckoutRequired: served }),
      })
    },
  )

  it('issues through the billing context while the SDK rail is off', async () => {
    flagState.billingSdkRailEnabled = false
    const response: CreateTopupResponse = {
      billing_op_id: 'op-1',
      topup_id: 'topup-1',
      status: 'completed',
      amount_cents: 1000,
    }
    vi.mocked(useBillingContext().topup).mockResolvedValue(response)

    await expect(useTopupOperation().topup(1000)).resolves.toBe(response)

    expect(mockCreateBillingSdk).not.toHaveBeenCalled()
  })

  it('issues through the SDK and keeps that rail after the flag flips', async () => {
    flagState.billingSdkRailEnabled = true
    vi.mocked(harness.sdk.topup.createTopupCheckout).mockResolvedValue({
      status: 'ok',
      operation: settledTopup('succeeded'),
      creditsReconciled: true,
    })
    const view = useTopupOperation()
    flagState.billingSdkRailEnabled = false

    await expect(view.topup(1000)).resolves.toEqual({
      billing_op_id: 'op-1',
      topup_id: '',
      status: 'completed',
      amount_cents: 1000,
    })
    expect(harness.sdk.topup.createTopupCheckout).toHaveBeenCalledWith({
      amountCents: 1000,
    })
    expect(useBillingContext().topup).not.toHaveBeenCalled()
  })

  it.for([
    { rail: 'legacy', flagOn: false, registers: true },
    { rail: 'SDK', flagOn: true, registers: false },
  ])(
    'registers exactly one poller per pending top-up on the $rail rail',
    ({ flagOn, registers }) => {
      flagState.billingSdkRailEnabled = flagOn
      const store = useBillingOperationStore()

      void useTopupOperation()
        .adoptPendingOperation('op-pending', { attemptStartedAt: 1000 })
        .catch(() => {})

      expect(store.startOperation).toHaveBeenCalledTimes(registers ? 1 : 0)
      if (registers) {
        expect(store.startOperation).toHaveBeenCalledWith(
          'op-pending',
          'topup',
          { attemptStartedAt: 1000 },
        )
      }
    },
  )

  it('surfaces an SDK refusal as a workspace error', async () => {
    flagState.billingSdkRailEnabled = true
    vi.mocked(harness.sdk.topup.createTopupCheckout).mockResolvedValue({
      status: 'error',
      code: 'REQUEST_FAILED',
      httpStatus: 503,
    })

    const refusal = await useTopupOperation()
      .topup(1000)
      .catch((error: unknown) => error)

    expect(refusal).toBeInstanceOf(WorkspaceApiError)
    expect(refusal).toMatchObject({ status: 503, code: 'REQUEST_FAILED' })
  })

  describe('createHostedCheckout', () => {
    type Refusal = { status: number; code: string }
    const busy: Refusal = { status: 409, code: 'TOPUP_CHECKOUT_BUSY' }
    const notPayable: Refusal = {
      status: 409,
      code: 'TOPUP_CHECKOUT_NOT_PAYABLE',
    }
    const unavailable: Refusal = {
      status: 503,
      code: 'TOPUP_CHECKOUT_UNAVAILABLE',
    }
    const returnUrl = 'https://cloud.comfy.org/topup-return'
    const autoTopUp: TopupAutoTopUpSettings = {
      threshold_credits: 1000,
      target_credits: 11_550,
      monthly_budget_cents: null,
    }

    const rails = [
      {
        rail: 'legacy',
        flagOn: false,
        mint: (outcomes: Array<string | Refusal>) => {
          const mint = vi.spyOn(billingApi, 'createTopupCheckout')
          for (const outcome of outcomes) {
            if (typeof outcome === 'string') {
              mint.mockResolvedValueOnce({ checkout_url: outcome })
            } else {
              mint.mockRejectedValueOnce(
                new WorkspaceApiError('refused', outcome.status, outcome.code),
              )
            }
          }
          return mint
        },
      },
      {
        rail: 'SDK',
        flagOn: true,
        mint: (outcomes: Array<string | Refusal>) => {
          const mint = vi.mocked(harness.sdk.topup.createHostedTopupCheckout)
          for (const outcome of outcomes) {
            mint.mockResolvedValueOnce(
              typeof outcome === 'string'
                ? { status: 'ok', url: outcome }
                : {
                    status: 'error',
                    code: 'REQUEST_FAILED',
                    httpStatus: outcome.status,
                    serverCode: serverCode(outcome.code),
                  },
            )
          }
          return mint
        },
      },
    ]

    beforeEach(() => {
      vi.useFakeTimers()
    })

    async function settle(promise: Promise<HostedCheckoutSession>) {
      const outcome = promise.then(
        (session) => session,
        (error: unknown) => ({ error }),
      )
      await vi.runAllTimersAsync()
      return outcome
    }

    it.for(
      rails.flatMap((rail) => [
        {
          ...rail,
          name: 'a busy then not-payable checkout',
          outcomes: [busy, notPayable, 'https://stripe/new'],
          autoTopUp: undefined,
        },
        {
          ...rail,
          name: 'an unavailable checkout',
          outcomes: [unavailable, 'https://stripe/new'],
          autoTopUp: undefined,
        },
        {
          ...rail,
          name: 'a busy checkout that turns on auto top-up',
          outcomes: [busy, 'https://stripe/new'],
          autoTopUp,
        },
        {
          ...rail,
          name: 'an unavailable checkout that turns on auto top-up',
          outcomes: [unavailable, 'https://stripe/new'],
          autoTopUp,
        },
      ]),
    )(
      'mints a fresh checkout after $name on the $rail rail',
      async ({ flagOn, mint, outcomes, autoTopUp }) => {
        flagState.billingSdkRailEnabled = flagOn
        const mintCheckout = mint(outcomes)

        const outcome = await settle(
          useTopupOperation().createHostedCheckout(
            1000,
            returnUrl,
            undefined,
            autoTopUp,
          ),
        )

        expect(outcome).toEqual({ url: 'https://stripe/new' })
        expect(mintCheckout).toHaveBeenCalledTimes(outcomes.length)
      },
    )

    it.for(
      rails.flatMap((rail) => [
        {
          ...rail,
          name: 'a 503 without the unavailable code',
          outcomes: [{ status: 503, code: 'UPSTREAM_UNAVAILABLE' }],
          attempts: 1,
        },
        {
          ...rail,
          name: 'the last retryable refusal',
          outcomes: [busy, busy, busy],
          attempts: 3,
        },
      ]),
    )(
      'surfaces $name on the $rail rail',
      async ({ flagOn, mint, outcomes, attempts }) => {
        flagState.billingSdkRailEnabled = flagOn
        const mintCheckout = mint(outcomes)

        const outcome = await settle(
          useTopupOperation().createHostedCheckout(1000, returnUrl),
        )

        expect(outcome).toEqual({ error: expect.any(WorkspaceApiError) })
        expect(mintCheckout).toHaveBeenCalledTimes(attempts)
      },
    )

    it.for(rails)(
      'refuses a not-payable checkout that turns on auto top-up at once on the $rail rail',
      async ({ flagOn, mint }) => {
        flagState.billingSdkRailEnabled = flagOn
        const mintCheckout = mint([notPayable, 'https://stripe/new'])

        const outcome = await settle(
          useTopupOperation().createHostedCheckout(
            1000,
            returnUrl,
            undefined,
            autoTopUp,
          ),
        )

        expect(outcome).toMatchObject({ error: notPayable })
        expect(mintCheckout).toHaveBeenCalledOnce()
      },
    )

    it('retries a plain not-payable checkout with a fresh key on the legacy rail', async () => {
      flagState.billingSdkRailEnabled = false
      setIngestApiAuth({
        getWorkspaceAuthHeader: async () => ({ Authorization: 'Bearer token' }),
        getFirebaseAuthHeader: async () => ({ Authorization: 'Bearer token' }),
        attachRetryInterceptor: () => {},
      })
      const post = vi
        .spyOn(ingestApiClient, 'post')
        .mockRejectedValueOnce(
          new WorkspaceApiError('refused', notPayable.status, notPayable.code),
        )
        .mockResolvedValueOnce({ data: { checkout_url: 'https://stripe/new' } })

      const outcome = await settle(
        useTopupOperation().createHostedCheckout(1000, returnUrl),
      )

      expect(outcome).toEqual({ url: 'https://stripe/new' })
      const keys = post.mock.calls.map(([, body]) => body)
      expect(keys).toEqual([
        expect.objectContaining({ idempotency_key: expect.any(String) }),
        expect.objectContaining({ idempotency_key: expect.any(String) }),
      ])
      expect(keys[0]).not.toEqual(keys[1])
    })

    it.for(rails)(
      'skips the $rail checkout if the scope was cancelled during preflight',
      async ({ flagOn, mint }) => {
        flagState.billingSdkRailEnabled = flagOn
        const mintCheckout = mint(['https://stripe/other-scope'])
        const scope = new AbortController()
        scope.abort()

        await expect(
          useTopupOperation().createHostedCheckout(
            1000,
            returnUrl,
            scope.signal,
          ),
        ).rejects.toBe(scope.signal.reason)
        expect(mintCheckout).not.toHaveBeenCalled()
      },
    )

    it.for(rails)(
      'sends no retry once the scope aborts during the backoff on the $rail rail',
      async ({ flagOn, mint }) => {
        flagState.billingSdkRailEnabled = flagOn
        const mintCheckout = mint([busy, 'https://stripe/other-scope'])
        const scope = new AbortController()

        const checkout = useTopupOperation()
          .createHostedCheckout(1000, returnUrl, scope.signal)
          .then(
            (session) => session,
            (error: unknown) => ({ error }),
          )
        await vi.advanceTimersByTimeAsync(500)
        scope.abort()
        await vi.runAllTimersAsync()

        expect(await checkout).toEqual({ error: expect.anything() })
        expect(mintCheckout).toHaveBeenCalledTimes(1)
      },
    )

    it.for(rails)(
      'hands the dialog scope to the $rail checkout request',
      async ({ flagOn, mint }) => {
        flagState.billingSdkRailEnabled = flagOn
        const mintCheckout = mint(['https://stripe/new'])
        const scope = new AbortController()

        await useTopupOperation().createHostedCheckout(
          1000,
          returnUrl,
          scope.signal,
        )

        expect(mintCheckout.mock.lastCall).toContainEqual(
          flagOn
            ? { amountCents: 1000, returnUrl, signal: scope.signal }
            : scope.signal,
        )
      },
    )

    it.for(rails)(
      'sends the auto top-up settings and returns the session id on the $rail rail',
      async ({ flagOn }) => {
        flagState.billingSdkRailEnabled = flagOn
        const autoTopUp = {
          threshold_credits: 1000,
          target_credits: 5000,
          monthly_budget_cents: null,
        }
        const mintCheckout = flagOn
          ? vi
              .mocked(harness.sdk.topup.createHostedTopupCheckout)
              .mockResolvedValueOnce({
                status: 'ok',
                url: 'https://stripe/new',
                sessionId: 'cs_1',
              })
          : vi.spyOn(billingApi, 'createTopupCheckout').mockResolvedValueOnce({
              checkout_url: 'https://stripe/new',
              session_id: 'cs_1',
            })

        await expect(
          useTopupOperation().createHostedCheckout(
            1000,
            returnUrl,
            undefined,
            autoTopUp,
          ),
        ).resolves.toEqual({ url: 'https://stripe/new', sessionId: 'cs_1' })
        expect(mintCheckout.mock.lastCall).toContainEqual(
          flagOn ? { amountCents: 1000, returnUrl, autoTopUp } : autoTopUp,
        )
      },
    )
  })
})
