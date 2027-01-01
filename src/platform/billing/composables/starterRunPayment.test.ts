import { PromptExecutionError } from '@comfyorg/api-client/ComfyApi'
import { beforeEach, expect, it, vi } from 'vitest'

import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { useDialogStore } from '@/stores/dialogStore'

import { runPaymentScope, showRunPayment } from './starterRunPayment'

const fixture = vi.hoisted(() => ({
  read: vi.fn(),
  scope: vi.fn(),
  record: vi.fn(),
}))
vi.mock(import('@/scripts/api'))
vi.mock('@/platform/billing/components/StarterRunPayment.vue', () => ({
  default: {},
}))
vi.mock('./useStarterCredit', () => ({
  currentCreditScope: fixture.scope,
  fetchStarterCredit: fixture.read,
  recordCreditMessage: fixture.record,
}))

beforeEach(() => {
  fixture.read.mockReset()
  fixture.record.mockClear()
  useRemoteConfigStore().acceptConfig({ deployment_run_payment: true }, true)
  fixture.scope.mockReturnValue({
    key: 'first',
    userId: 'u',
    workspaceId: 'workspace',
  })
})

function refused(type: string, reason?: string) {
  return new PromptExecutionError(
    {
      error: { type, message: 'refused', details: '', extra_info: {}, reason },
    },
    402,
  )
}

it.for(['expired', 'exhausted'])(
  'opens recovery only after a confirmed %s payment refusal',
  async (state) => {
    fixture.read.mockResolvedValue({
      state,
      amount_cents: 1000,
      remaining_cents: 0,
    })
    expect(
      await showRunPayment(
        runPaymentScope(),
        refused('PAYMENT_REQUIRED', 'no_funds'),
      ),
    ).toBe(true)
    expect(useDialogStore().showDialog).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        props: expect.objectContaining({ amountCents: 1000 }),
      }),
    )
    expect(fixture.record).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ reason: state }),
      'refused',
    )
  },
)

it('leaves unrelated errors, budget stops and disabled offers alone', async () => {
  expect(
    await showRunPayment(
      runPaymentScope(),
      refused('PAYMENT_REQUIRED', 'manual_block'),
    ),
  ).toBe(false)
  expect(
    await showRunPayment(
      runPaymentScope(),
      refused('PARTNER_NODE_PAYMENT_REQUIRED'),
    ),
  ).toBe(false)
  expect(
    await showRunPayment(runPaymentScope(), refused('PAYMENT_REQUIRED')),
  ).toBe(false)
  expect(
    await showRunPayment(
      runPaymentScope(),
      refused('FREE_TIER_EXHAUSTED', 'google_sign_in_required'),
    ),
  ).toBe(false)
  useRemoteConfigStore().acceptConfig({ deployment_run_payment: false }, true)
  expect(
    await showRunPayment(runPaymentScope(), refused('FREE_TIER_EXHAUSTED')),
  ).toBe(false)
  expect(fixture.read).not.toHaveBeenCalled()
})

it('drops a response after a workspace switch', async () => {
  fixture.read.mockImplementationOnce(async () => {
    fixture.scope.mockReturnValue({ key: 'next' })
    return { state: 'expired', remaining_cents: 0, amount_cents: 1000 }
  })
  expect(
    await showRunPayment(runPaymentScope(), refused('FREE_TIER_EXHAUSTED')),
  ).toBe(false)
  expect(useDialogStore().showDialog).not.toHaveBeenCalled()
})

it.for([
  undefined,
  { state: 'pending' },
  { state: 'expired' },
  { state: 'active', remaining_cents: 20 },
  { state: 'expired', remaining_cents: 1, amount_cents: 1000 },
])(
  'keeps ordinary payment recovery for unconfirmed balance %#',
  async (offer) => {
    fixture.read.mockResolvedValueOnce(offer)
    expect(
      await showRunPayment(runPaymentScope(), refused('FREE_TIER_EXHAUSTED')),
    ).toBe(false)
    expect(useDialogStore().showDialog).not.toHaveBeenCalled()
  },
)
