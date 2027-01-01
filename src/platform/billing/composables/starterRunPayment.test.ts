import { PromptExecutionError } from '@comfyorg/api-client/ComfyApi'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'

import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { useDialogStore } from '@/stores/dialogStore'

import {
  runPaymentScope,
  showCreditReceived,
  showDeployPayment,
  showRunPayment,
} from './starterRunPayment'

const fixture = vi.hoisted(() => ({
  read: vi.fn(),
  scope: vi.fn(),
  record: vi.fn(),
}))
vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn(),
}))
vi.mock<unknown>(
  import('@/platform/billing/components/StarterRunPayment.vue'),
  () => ({
    default: {},
  }),
)
vi.mock<unknown>(
  import('@/platform/billing/components/StarterCreditReceived.vue'),
  () => ({
    default: {},
  }),
)
vi.mock<unknown>(import('./useStarterCredit'), () => ({
  currentCreditScope: fixture.scope,
  fetchStarterCredit: fixture.read,
  recordCreditMessage: fixture.record,
}))

beforeEach(() => {
  useRemoteConfigStore().acceptConfig({ deployment_run_payment: true }, true)
  fixture.scope.mockReturnValue({
    key: 'first',
    userId: 'u',
    workspaceId: 'workspace',
  })
})

function refused(type: string, reason?: string) {
  const error = { type, message: 'refused' }
  return new PromptExecutionError(
    { error: reason === undefined ? error : { ...error, reason } },
    402,
  )
}

it.for([
  { state: 'expired', type: 'PAYMENT_REQUIRED', reason: 'no_funds' },
  { state: 'exhausted', type: 'FREE_TIER_EXHAUSTED', reason: undefined },
])(
  'opens recovery only after a confirmed $state payment refusal',
  async ({ state, type, reason }) => {
    fixture.read.mockResolvedValue({
      state,
      amount_cents: 1000,
      remaining_cents: 0,
    })
    expect(await showRunPayment(runPaymentScope(), refused(type, reason))).toBe(
      true,
    )
    expect(useDialogStore().showDialog).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        props: expect.objectContaining({
          notice: expect.objectContaining({
            offer: expect.objectContaining({ amount_cents: 1000 }),
          }),
        }),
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
  const locked = new PromptExecutionError(
    {
      error: {
        type: 'FREE_TIER_EXHAUSTED',
        message: 'Subscription required',
        credits_locked: true,
      },
    },
    402,
  )
  expect(await showRunPayment(runPaymentScope(), locked)).toBe(false)
  useRemoteConfigStore().acceptConfig({ deployment_run_payment: false }, true)
  expect(
    await showRunPayment(runPaymentScope(), refused('FREE_TIER_EXHAUSTED')),
  ).toBe(false)
  expect(fixture.read).not.toHaveBeenCalled()
})

it('preserves a delegated manual hold even when the offer has ended', async () => {
  fixture.read.mockResolvedValue({
    state: 'exhausted',
    amount_cents: 1000,
    remaining_cents: 0,
  })
  const hold = new PromptExecutionError(
    {
      error: {
        type: 'PLATFORM_REFUSED',
        details: 'insufficient_credits',
        message: 'Spending is blocked by policy',
        extra_info: {},
      },
    },
    402,
  )
  expect(await showRunPayment(runPaymentScope(), hold)).toBe(false)
  expect(fixture.read).not.toHaveBeenCalled()
  expect(useDialogStore().showDialog).not.toHaveBeenCalled()
  expect(fixture.record).not.toHaveBeenCalled()
})

it('restores ordinary recovery when the status request stalls', async () => {
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })
  fixture.read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        setTimeout(
          () =>
            resolve({
              state: 'expired',
              amount_cents: 1000,
              remaining_cents: 0,
            }),
          1600,
        )
      }),
  )
  const result = showRunPayment(
    runPaymentScope(),
    refused('FREE_TIER_EXHAUSTED'),
  )
  await vi.advanceTimersByTimeAsync(1500)
  expect(await result).toBe(false)
  await vi.advanceTimersByTimeAsync(100)
  expect(useDialogStore().showDialog).not.toHaveBeenCalled()
  expect(fixture.record).not.toHaveBeenCalled()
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
  { state: 'active', remaining_cents: 20 },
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

it('replaces an open payment dialog with the latest refusal', () => {
  const dialogs = useDialogStore()
  vi.mocked(dialogs.showDialog).mockRestore()
  vi.mocked(dialogs.closeDialog).mockRestore()
  const open = (deploymentName: string) =>
    showDeployPayment({
      notice: fromPartial({}),
      isCurrent: () => true,
      deploymentName,
    })

  open('first')
  open('second')

  expect(
    dialogs.dialogStack.map(({ contentProps }) => contentProps.deploymentName),
  ).toEqual(['second'])
})

it('shows only the latest credit dialog', () => {
  const dialogs = useDialogStore()
  vi.mocked(dialogs.showDialog).mockRestore()
  vi.mocked(dialogs.closeDialog).mockRestore()
  const receive = (offer_ref: string) =>
    showCreditReceived({
      notice: fromPartial({
        userId: 'u',
        offer: { workspace_id: 'workspace', offer_ref },
      }),
      isCurrent: () => true,
    })
  const expectOnly = (key: string, offer_ref: string) => {
    expect(
      dialogs.dialogStack.map((dialog) => ({
        key: dialog.key,
        notice: dialog.contentProps.notice,
      })),
    ).toEqual([
      {
        key,
        notice: expect.objectContaining({
          offer: expect.objectContaining({ offer_ref }),
        }),
      },
    ])
  }

  receive('first')
  receive('second')
  expectOnly('starter-credit-received', 'second')

  showDeployPayment({
    notice: fromPartial({ offer: { offer_ref: 'second' } }),
    isCurrent: () => true,
    deploymentName: 'portraits',
  })
  expectOnly('deployment-run-payment', 'second')

  receive('third')
  expectOnly('starter-credit-received', 'third')
})
