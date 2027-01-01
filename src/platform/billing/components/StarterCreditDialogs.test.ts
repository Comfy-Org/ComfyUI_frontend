import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { expect, it, vi } from 'vitest'
import { ref } from 'vue'

import { i18n } from '@/i18n'
import type { CreditMessage } from '@/platform/billing/composables/useStarterCredit'

import StarterCreditReceived from './StarterCreditReceived.vue'
import StarterRunPayment from './StarterRunPayment.vue'

const track = vi.hoisted(() => vi.fn())
vi.mock<unknown>(
  import('@/platform/billing/composables/useBillingDialogs'),
  () => ({ useBillingDialogs: () => ({}) }),
)
vi.mock(import('@/platform/billing/composables/useStarterCredit'), () => ({
  recordCreditMessage: track,
}))

function notice(
  scope: 'dev_platform' | 'shared',
  state: 'active' | 'exhausted',
): CreditMessage {
  const offer = {
    workspace_id: 'team',
    offer_ref: 'offer',
    scope,
    amount_cents: 1000,
    expires_at: '2099-01-16T12:00:00Z',
  }
  return {
    userId: 'member',
    offer:
      state === 'active'
        ? { ...offer, state, remaining_cents: 1000 }
        : { ...offer, state, remaining_cents: 0 },
    message: state === 'active' ? 'build_confirmation' : 'deploy_payment',
    reason: state,
  }
}

it.for([
  {
    scope: 'dev_platform' as const,
    body: 'It covers GPU time and storage for your deployments until Jan 16.',
  },
  {
    scope: 'shared' as const,
    body: 'You can use it on Comfy Cloud until Jan 16.',
  },
])('says what the $scope credit covers', async ({ scope, body }) => {
  const onClose = vi.fn()
  const received = notice(scope, 'active')
  render(StarterCreditReceived, {
    props: { notice: received, isCurrent: () => true, onClose },
    global: { plugins: [i18n] },
  })

  expect(
    screen.getByText("You've received $10 in starter credit"),
  ).toBeVisible()
  expect(screen.getByText(body)).toBeVisible()
  expect(track).toHaveBeenCalledWith(received, 'shown')
  await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
  expect(onClose).toHaveBeenCalledOnce()
})

it('names the deployment that was refused, as typed', () => {
  render(StarterRunPayment, {
    props: {
      notice: notice('dev_platform', 'exhausted'),
      isCurrent: () => true,
      deploymentName: 'Ana & <Ben>',
      onClose: vi.fn(),
    },
    global: { plugins: [i18n] },
  })

  expect(screen.getByText("You've used your $10 starter credit")).toBeVisible()
  expect(
    screen.getByText(
      "Ana & <Ben> wasn't deployed. Choose a Cloud plan or add credits to deploy it.",
    ),
  ).toBeVisible()
})

it('closes when the signed-in owner changes', () => {
  const current = ref(true)
  const onClose = vi.fn()
  render(StarterCreditReceived, {
    props: {
      notice: notice('dev_platform', 'active'),
      isCurrent: () => current.value,
      onClose,
    },
    global: { plugins: [i18n] },
  })
  expect(onClose).not.toHaveBeenCalled()
  current.value = false
  expect(onClose).toHaveBeenCalledOnce()
})
