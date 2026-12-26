import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import type { SubscriptionInfo } from '@/platform/billing/composables/types'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingUI } from '@/platform/billing/composables/useBillingUI'
import { useSubscriptionPaywall } from '@/platform/billing/composables/useSubscriptionPaywall'
import { receiveServerFact } from '@/platform/serverFacts/serverFact'

import SubscribeToRun from './SubscribeToRun.vue'

const mockCanManageSubscription = ref(true)

vi.mock(import('@/platform/billing/composables/useSubscriptionPaywall'))

vi.mock(import('@/platform/billing/composables/useBillingUI'))

vi.mock(import('@/platform/billing/composables/useBillingContext'))

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: true,
}))

vi.mock(import('@comfyorg/telemetry'))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      subscription: {
        subscribeToRun: 'Subscribe',
        subscribeToRunFull: 'Subscribe to Run',
        inactive: {
          runLabel: 'Run',
          memberRunTooltip: 'Contact your workspace owner to resubscribe',
        },
      },
    },
  },
})

function renderButton() {
  const defaultPermissions = useBillingUI().permissions.value
  useBillingUI().permissions = computed(() => ({
    ...defaultPermissions,
    canManageSubscription: receiveServerFact(
      'can_manage_subscription',
      mockCanManageSubscription.value,
    ),
  }))
  vi.mocked(useTelemetry).mockReturnValue(null)
  const user = userEvent.setup()
  const result = render(SubscribeToRun, {
    global: {
      plugins: [i18n],
    },
  })
  return { ...result, user }
}

describe('SubscribeToRun', () => {
  beforeEach(() => {
    useBillingUI()
    mockCanManageSubscription.value = true
  })

  it('shows the subscribe label for owners who can manage the subscription', () => {
    renderButton()

    expect(screen.getByTestId('subscribe-to-run-button')).toHaveTextContent(
      'Subscribe to Run',
    )
  })

  it('shows a neutral run label for members who cannot subscribe', () => {
    mockCanManageSubscription.value = false
    renderButton()

    const button = screen.getByTestId('subscribe-to-run-button')
    expect(button).toHaveTextContent('Run')
    expect(button).not.toHaveTextContent('Subscribe')
  })

  it('opens the subscription dialog for owners on click', async () => {
    const { user } = renderButton()

    await user.click(screen.getByTestId('subscribe-to-run-button'))

    expect(
      useSubscriptionPaywall().showSubscriptionDialog,
    ).toHaveBeenCalledExactlyOnceWith({ reason: 'subscribe_to_run' })
  })

  it('says why credits did not help when the inactive account holds funds', async () => {
    const context = useBillingContext()
    vi.mocked(useBillingContext).mockReturnValue({
      ...context,
      subscription: computed(() =>
        fromPartial<SubscriptionInfo>({ isActive: false, hasFunds: true }),
      ),
      subscriptionState: computed(() => 'never_subscribed' as const),
    })
    const { user } = renderButton()

    await user.click(screen.getByTestId('subscribe-to-run-button'))

    expect(
      useSubscriptionPaywall().showSubscriptionDialog,
    ).toHaveBeenCalledExactlyOnceWith({
      reason: 'subscribe_to_run',
      creditsLocked: true,
    })
  })

  it('routes members to the same role-aware dialog on click', async () => {
    mockCanManageSubscription.value = false
    const { user } = renderButton()

    await user.click(screen.getByTestId('subscribe-to-run-button'))

    expect(
      useSubscriptionPaywall().showSubscriptionDialog,
    ).toHaveBeenCalledExactlyOnceWith({ reason: 'subscribe_to_run' })
  })
})
