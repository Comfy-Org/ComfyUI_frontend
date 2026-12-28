import { reportError } from '@comfyorg/telemetry/reportError'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { formatCreditsFromCents } from '@/base/credits/comfyCredits'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import type {
  BalanceInfo,
  SubscriptionInfo,
} from '@/platform/billing/composables/types'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingDialogs } from '@/platform/billing/composables/useBillingDialogs'
import { useSettingsDialog } from '@/platform/settings/composables/useSettingsDialog'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

import CurrentUserPopoverLegacy from './CurrentUserPopoverLegacy.vue'

vi.mock(import('@/platform/settings/composables/useSettingsDialog'))

const originalWindowOpen = window.open
beforeEach(() => {
  const billing = vi.mocked(useBillingContext())
  billing.canAccessSubscriptionFeatures = computed(
    () => mockCanAccessSubscriptionFeatures.value,
  )
  billing.tier = computed(() => mockTier.value)
  billing.subscription = computed(() => mockSubscription.value)
  billing.balance = computed(() => mockBalance.value)
  billing.isLoading = mockIsLoading
  billing.isTeamPlan = computed(() => mockIsTeamPlan.value)
  mockBalanceReadFailed.value = false
  billing.balanceReadFailed = computed(() => mockBalanceReadFailed.value)
  vi.mocked(useBillingContext).mockReturnValue(billing)

  window.open = vi.fn()
})

afterAll(() => {
  window.open = originalWindowOpen
})

vi.mock(import('@/platform/auth/composables/useCurrentUser'))

vi.mock(import('@/platform/billing/composables/useBillingDialogs'))

function makeSubscription(
  overrides: Partial<SubscriptionInfo> = {},
): SubscriptionInfo {
  return {
    isActive: true,
    tier: 'CREATOR',
    duration: 'MONTHLY',
    planSlug: null,
    scheduledChange: null,
    renewalDate: null,
    endDate: null,
    isCancelled: false,
    hasFunds: true,
    agentHasFunds: true,
    ...overrides,
  }
}

const mockCanAccessSubscriptionFeatures = ref(true)
const mockTier = ref<SubscriptionInfo['tier']>('CREATOR')
const mockSubscription = ref<SubscriptionInfo | null>(makeSubscription())
const mockBalance = ref<BalanceInfo | null>(null)
const mockBalanceReadFailed = ref(false)
const mockIsLoading = ref(false)
const mockIsTeamPlan = ref(false)

vi.mock(import('@/platform/billing/composables/useBillingContext'))

vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))

vi.mock(import('@/base/credits/comfyCredits'), () => ({
  formatCreditsFromCents: vi.fn(({ cents }) => (cents / 100).toString()),
}))

vi.mock(import('@comfyorg/telemetry'))

describe('CurrentUserPopoverLegacy', () => {
  beforeEach(() => {
    useCurrentUser().userPhotoUrl = computed(
      () => 'https://example.com/avatar.jpg',
    )
    useCurrentUser().userDisplayName = computed(() => 'Test User')
    useCurrentUser().userEmail = computed(() => 'test@example.com')
    mockCanAccessSubscriptionFeatures.value = true
    mockTier.value = 'CREATOR'
    mockSubscription.value = makeSubscription()
    mockBalance.value = {
      amountMicros: 100_000,
      effectiveBalanceMicros: 100_000,
      currency: 'usd',
    }
    mockIsLoading.value = false
  })

  function renderComponent(teamWorkspaceState?: Record<string, unknown>) {
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: enMessages },
    })
    const onClose = vi.fn()
    const user = userEvent.setup()

    if (teamWorkspaceState) {
      useTeamWorkspaceStore().$patch(teamWorkspaceState)
    }

    render(CurrentUserPopoverLegacy, {
      global: {
        plugins: [i18n, getActivePinia()!],
        stubs: {
          Divider: true,
        },
      },
      props: {
        onClose,
      },
    })

    return { user, onClose }
  }

  it('renders user information correctly', () => {
    renderComponent()

    expect(screen.getByText('Test User')).toBeInTheDocument()
    expect(screen.getByText('test@example.com')).toBeInTheDocument()
  })

  it('fetches the balance through the billing facade on mount', () => {
    renderComponent()

    expect(useBillingContext().fetchBalance).toHaveBeenCalled()
  })

  it('reports a failed balance read once instead of leaving it unhandled', async () => {
    const failure = new Error('Balance temporarily unavailable')
    vi.mocked(useBillingContext().fetchBalance).mockRejectedValueOnce(failure)

    renderComponent()

    await vi.waitFor(() =>
      expect(reportError).toHaveBeenCalledWith(failure, {
        surface: 'billing',
        errorType: 'error_refreshing_balance',
        level: 'warning',
      }),
    )
    expect(reportError).toHaveBeenCalledOnce()
  })

  describe('subscription tier badge', () => {
    it('renders the tier name derived from the facade tier', () => {
      renderComponent()

      expect(screen.getByText('Creator')).toBeInTheDocument()
    })

    it('renders the yearly tier name when the facade subscription is annual', () => {
      mockSubscription.value = makeSubscription({ duration: 'ANNUAL' })

      renderComponent()

      expect(screen.getByText('Creator Yearly')).toBeInTheDocument()
    })

    it('hides the badge when the facade reports no tier', () => {
      mockTier.value = null
      mockSubscription.value = null

      renderComponent()

      expect(screen.queryByText('Creator')).not.toBeInTheDocument()
    })
  })

  it('formats and displays the facade balance', () => {
    renderComponent()

    expect(formatCreditsFromCents).toHaveBeenCalledWith({
      cents: 100_000,
      locale: 'en',
      numberOptions: {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      },
    })

    expect(screen.getByText('1000')).toBeInTheDocument()
  })

  it('shows a skeleton instead of the balance while billing is loading', () => {
    mockIsLoading.value = true

    renderComponent()

    expect(screen.queryByText('1000')).not.toBeInTheDocument()
  })

  it('renders logout menu item with correct text', () => {
    renderComponent()

    expect(screen.getByTestId('logout-menu-item')).toBeInTheDocument()
    expect(screen.getByText('Log Out')).toBeInTheDocument()
  })

  describe('credits help icon (FE-617)', () => {
    it('shows unified-credits help on hover', async () => {
      const { user } = renderComponent()

      const helpButton = screen.getByRole('button', {
        name: /We've unified payments across Comfy/,
      })
      await user.hover(helpButton)
      expect(await screen.findByTestId('tooltip-content')).toHaveTextContent(
        enMessages.credits.unified.tooltip.replace(/\s+/g, ' '),
      )
    })
  })

  it('opens user settings and emits close event when settings item is clicked', async () => {
    const { user, onClose } = renderComponent()

    expect(screen.getByTestId('user-settings-menu-item')).toBeInTheDocument()

    await user.click(screen.getByTestId('user-settings-menu-item'))

    expect(useSettingsDialog().show).toHaveBeenCalledWith('user')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes the menu while sign-out is in progress', async () => {
    vi.mocked(useCurrentUser().handleSignOut).mockReturnValue(
      new Promise(() => {}),
    )
    const { user, onClose } = renderComponent()

    await user.click(screen.getByTestId('logout-menu-item'))

    expect(useCurrentUser().handleSignOut).toHaveBeenCalledOnce()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('opens API pricing docs and emits close event when partner nodes item is clicked', async () => {
    const { user, onClose } = renderComponent()

    expect(screen.getByTestId('partner-nodes-menu-item')).toBeInTheDocument()

    await user.click(screen.getByTestId('partner-nodes-menu-item'))

    expect(window.open).toHaveBeenCalledWith(
      'https://docs.comfy.org/tutorials/partner-nodes/pricing?utm_source=comfyui_local&utm_medium=product&utm_campaign=user_menu',
      '_blank',
    )
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it.for([
    { canTopUp: true, canSubscribeSelfServe: false, visible: true },
    { canTopUp: false, canSubscribeSelfServe: true, visible: false },
  ])(
    'renders add-credits from can_top_up alone ($canTopUp, subscribe $canSubscribeSelfServe)',
    ({ canTopUp, canSubscribeSelfServe, visible }) => {
      useBillingCapabilities().canTopUp = computed(() => canTopUp)
      useBillingCapabilities().canSubscribeSelfServe = computed(
        () => canSubscribeSelfServe,
      )
      renderComponent()

      expect(screen.queryByTestId('add-credits-button') !== null).toBe(visible)
    },
  )

  it('opens top-up dialog and emits close event when top-up button is clicked', async () => {
    const { user, onClose } = renderComponent()

    expect(screen.getByTestId('add-credits-button')).toBeInTheDocument()

    await user.click(screen.getByTestId('add-credits-button'))

    expect(
      useBillingDialogs().showTopUpCreditsDialog,
    ).toHaveBeenCalledExactlyOnceWith({ source: 'avatar_menu_plans' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('opens Plan & Credits from the legacy account menu', async () => {
    const { user, onClose } = renderComponent()

    const menuItem = screen.getByTestId('manage-plan-menu-item')
    expect(menuItem).toHaveTextContent(enMessages.credits.credits)

    await user.click(menuItem)

    expect(useSettingsDialog().show).toHaveBeenCalledWith('workspace')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  describe('facade balance handling', () => {
    it('uses effectiveBalanceMicros when present (positive balance)', () => {
      mockBalance.value = {
        amountMicros: 200_000,
        effectiveBalanceMicros: 150_000,
        currency: 'usd',
      }

      renderComponent()

      expect(formatCreditsFromCents).toHaveBeenCalledWith({
        cents: 150_000,
        locale: 'en',
        numberOptions: {
          minimumFractionDigits: 0,
          maximumFractionDigits: 2,
        },
      })
      expect(screen.getByText('1500')).toBeInTheDocument()
    })

    it('uses effectiveBalanceMicros when zero', () => {
      mockBalance.value = {
        amountMicros: 100_000,
        effectiveBalanceMicros: 0,
        currency: 'usd',
      }

      renderComponent()

      expect(formatCreditsFromCents).toHaveBeenCalledWith({
        cents: 0,
        locale: 'en',
        numberOptions: {
          minimumFractionDigits: 0,
          maximumFractionDigits: 2,
        },
      })
      expect(screen.getByText('0')).toBeInTheDocument()
    })

    it('uses effectiveBalanceMicros when negative', () => {
      mockBalance.value = {
        amountMicros: 0,
        effectiveBalanceMicros: -50_000,
        currency: 'usd',
      }

      renderComponent()

      expect(formatCreditsFromCents).toHaveBeenCalledWith({
        cents: -50_000,
        locale: 'en',
        numberOptions: {
          minimumFractionDigits: 0,
          maximumFractionDigits: 2,
        },
      })
      expect(screen.getByText('-500')).toBeInTheDocument()
    })

    it('falls back to amountMicros when effectiveBalanceMicros is missing', () => {
      mockBalance.value = {
        amountMicros: 100_000,
        currency: 'usd',
      }

      renderComponent()

      expect(formatCreditsFromCents).toHaveBeenCalledWith({
        cents: 100_000,
        locale: 'en',
        numberOptions: {
          minimumFractionDigits: 0,
          maximumFractionDigits: 2,
        },
      })
      expect(screen.getByText('1000')).toBeInTheDocument()
    })

    it('shows a failed balance read as unavailable, not as 0 credits', () => {
      mockBalance.value = null
      mockBalanceReadFailed.value = true

      renderComponent()

      expect(
        screen.getByTestId('credits-balance-unavailable'),
      ).toHaveTextContent('—')
      expect(
        screen.getByText("Couldn't load your balance."),
      ).toBeInTheDocument()
      expect(screen.queryByText('0')).not.toBeInTheDocument()
    })

    it('does not report an unread balance as failed before any read failed', () => {
      mockBalance.value = null

      renderComponent()

      expect(
        screen.queryByTestId('credits-balance-unavailable'),
      ).not.toBeInTheDocument()
    })

    it('keeps a known zero balance as 0', () => {
      mockBalance.value = { amountMicros: 0, currency: 'usd' }

      renderComponent()

      expect(
        screen.queryByTestId('credits-balance-unavailable'),
      ).not.toBeInTheDocument()
      expect(screen.getByText('0')).toBeInTheDocument()
    })
  })
  describe('workspace selector (non-cloud)', () => {
    const workspace = (overrides: Record<string, unknown>) => ({
      isSubscribed: false,
      subscriptionPlan: null,
      subscriptionTier: null,
      members: [],
      pendingInvites: [],
      ...overrides,
    })

    const readyWorkspaceState = {
      initState: 'ready',
      activeWorkspaceId: 'ws-personal',
      isFetchingWorkspaces: false,
      workspaces: [
        workspace({
          id: 'ws-personal',
          name: 'Personal Workspace',
          type: 'personal',
          role: 'owner',
        }),
        workspace({
          id: 'ws-team',
          name: 'Team Comfy',
          type: 'team',
          role: 'member',
        }),
      ],
    }

    it('stays hidden while the workspace store is not hydrated', () => {
      renderComponent()

      expect(screen.queryByTestId('workspace-switcher-trigger')).toBeNull()
    })

    it.for(['ready', 'error'])(
      'stays hidden when workspace initialization is %s without workspaces',
      (initState) => {
        renderComponent({
          initState,
          activeWorkspaceId: null,
          isFetchingWorkspaces: false,
          workspaces: [],
        })

        expect(screen.queryByTestId('workspace-switcher-trigger')).toBeNull()
      },
    )

    it('shows the trigger and opens the switcher once the store is ready', async () => {
      const { user } = renderComponent(readyWorkspaceState)

      const trigger = screen.getByTestId('workspace-switcher-trigger')
      expect(trigger).toHaveAttribute('aria-expanded', 'false')
      expect(trigger).toHaveAttribute('aria-haspopup', 'dialog')
      expect(screen.queryByTestId('workspace-switcher-panel')).toBeNull()

      await user.click(trigger)

      const panel = screen.getByRole('dialog')
      expect(panel).toBe(screen.getByTestId('workspace-switcher-panel'))
      expect(trigger).toHaveAttribute('aria-controls', panel.id)
      expect(trigger).toHaveAttribute('aria-expanded', 'true')
    })

    it('closes the switcher on Escape or a click elsewhere', async () => {
      const { user } = renderComponent(readyWorkspaceState)
      const trigger = screen.getByTestId('workspace-switcher-trigger')

      await user.click(trigger)
      await user.keyboard('{Escape}')
      expect(screen.queryByTestId('workspace-switcher-panel')).toBeNull()

      await user.click(trigger)
      await user.click(screen.getByText('Test User'))
      expect(screen.queryByTestId('workspace-switcher-panel')).toBeNull()
    })

    it('closes the keyboard-opened workspace name tooltip on Escape', async () => {
      Object.assign(useTeamWorkspaceStore(), {
        workspaceName: 'Personal Workspace',
      })
      const { user } = renderComponent(readyWorkspaceState)

      screen.getByTestId('workspace-switcher-trigger').focus()
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        'Personal Workspace',
      )

      await user.keyboard('{Escape}')
      expect(screen.queryByRole('tooltip')).toBeNull()
    })

    it('keeps credits visible but hides top-up for workspace members', () => {
      mockCanAccessSubscriptionFeatures.value = false
      useBillingCapabilities().canTopUp = computed(() => false)
      renderComponent({
        ...readyWorkspaceState,
        activeWorkspaceId: 'ws-team',
      })

      expect(screen.getByTestId('manage-plan-menu-item')).toHaveTextContent(
        enMessages.credits.credits,
      )
      expect(screen.queryByTestId('add-credits-button')).toBeNull()
    })
  })
})
