import { PromptExecutionError } from '@comfyorg/api-client/ComfyApi'
import { beforeEach, expect, it, vi } from 'vitest'

import { runPaymentScope, showRunPayment } from './starterRunPayment'

const fixture = vi.hoisted(() => ({
  show: vi.fn(),
  read: vi.fn(),
  scope: vi.fn(),
  enabled: vi.fn(),
  record: vi.fn(),
}))
vi.mock('@/scripts/api', () => ({ api: { getServerFeature: fixture.enabled } }))
vi.mock('@/platform/billing/components/StarterRunPayment.vue', () => ({
  default: {},
}))
vi.mock('@/stores/dialogStore', () => ({
  useDialogStore: () => ({ showDialog: fixture.show }),
}))
vi.mock('./useStarterCredit', () => ({
  currentCreditScope: fixture.scope,
  fetchStarterCredit: fixture.read,
  recordCreditMessage: fixture.record,
}))

beforeEach(() => {
  vi.clearAllMocks()
  fixture.enabled.mockReturnValue(true)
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

it.each(['expired', 'exhausted'])(
  'opens recovery only after a confirmed %s payment refusal',
  async (state) => {
    fixture.read.mockResolvedValue({ state, remaining_cents: 0 })
    expect(
      await showRunPayment(
        runPaymentScope(),
        refused('PAYMENT_REQUIRED', 'no_funds'),
      ),
    ).toBe(true)
    expect(fixture.show).toHaveBeenCalledOnce()
    expect(fixture.record).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ reason: state }),
      'eligible',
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
  fixture.enabled.mockReturnValue(false)
  expect(
    await showRunPayment(runPaymentScope(), refused('FREE_TIER_EXHAUSTED')),
  ).toBe(false)
  expect(fixture.read).not.toHaveBeenCalled()
})

it('drops a response after a workspace switch', async () => {
  fixture.read.mockImplementationOnce(async () => {
    fixture.scope.mockReturnValue({ key: 'next' })
    return { state: 'expired' }
  })
  expect(
    await showRunPayment(runPaymentScope(), refused('FREE_TIER_EXHAUSTED')),
  ).toBe(false)
  expect(fixture.show).not.toHaveBeenCalled()
})

it('keeps ordinary payment recovery for missing and unconfirmed balances', async () => {
  for (const offer of [
    undefined,
    { state: 'pending' },
    { state: 'expired' },
    { state: 'active', remaining_cents: 20 },
    { state: 'expired', remaining_cents: 1 },
  ]) {
    fixture.read.mockResolvedValueOnce(offer)
    expect(
      await showRunPayment(runPaymentScope(), refused('FREE_TIER_EXHAUSTED')),
    ).toBe(false)
  }
  expect(fixture.show).not.toHaveBeenCalled()
})
