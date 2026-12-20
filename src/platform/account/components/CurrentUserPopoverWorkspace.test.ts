import { setImmediate } from 'node:timers/promises'

import type { BillingStatus, BillingTopUpDenial } from '@comfyorg/billing-core'
import type { HostedTopupCheckout } from '@comfyorg/ingest-types'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import enMessages from '@/locales/en/main.json'
import CurrentUserPopoverWorkspace from '@/platform/account/components/CurrentUserPopoverWorkspace.vue'
import { useAccountUI } from '@/platform/account/composables/useAccountUI'
import { useWorkspaceDialogs } from '@/platform/account/composables/useWorkspaceDialogs'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import type { DesktopHostAuthBridge } from '@/platform/auth/desktopHost/desktopHostAuthBridge'
import {
  startDesktopHostSession,
  stopDesktopHostSession,
} from '@/platform/auth/desktopHost/desktopHostSession'
import { billingApi } from '@/platform/billing/api/billingApi'
import { paymentRecoveryAvailableFact } from '@/platform/billing/composables/__mocks__/useBillingCapabilities'
import type {
  BalanceInfo,
  SubscriptionInfo,
} from '@/platform/billing/composables/types'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingDialogs } from '@/platform/billing/composables/useBillingDialogs'
import { useBillingRouting } from '@/platform/billing/composables/useBillingRouting'
import { useSubscriptionDialog } from '@/platform/billing/subscription/composables/useSubscriptionDialog'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { receiveServerFact } from '@/platform/serverFacts/serverFact'
import { useSettingsDialog } from '@/platform/settings/composables/useSettingsDialog'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

const state = vi.hoisted(() => {
  function initialPlanSlug(): string | null {
    return 'pro-monthly'
  }

  function initialBillingWebUrl(): URL | null {
    return new URL('http://localhost:5174')
  }

  function initialBillingStatus(): BillingStatus {
    return 'paid'
  }

  return {
    isCloud: true,
    billingStatus: initialBillingStatus(),
    canAccessSubscriptionFeatures: true,
    isCancelled: false,
    planSlug: initialPlanSlug(),
    canManageSubscription: false,
    canManageSubscriptionLifecycle: false,
    canReactivatePlan: false,
    canOpenPricingSurface: false,
    shouldUseWorkspaceBilling: true,
    billingWebUrl: initialBillingWebUrl(),
  }
})

vi.mock(import('@/platform/auth/composables/useCurrentUser'))

vi.mock(import('@/platform/billing/composables/useBillingContext'))

vi.mock(import('@/platform/account/composables/useAccountUI'))

vi.mock(import('@/platform/billing/composables/useBillingCapabilities'))

vi.mock(import('@/platform/billing/composables/useBillingRouting'))

vi.mock(
  import('@/platform/billing/subscription/composables/useSubscriptionDialog'),
)

vi.mock(import('@/platform/settings/composables/useSettingsDialog'))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return state.isCloud
  },
}))

vi.mock(import('@/platform/billing/composables/useBillingDialogs'))
vi.mock(import('@/platform/account/composables/useWorkspaceDialogs'))

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/workspace/api/projectsApi'))

vi.mock<unknown>(import('@/platform/billing/billingWeb'), () => ({
  getBillingWebUrl: () => state.billingWebUrl,
}))

// Pins the billing family the hosted route derives; an unmapped one fails closed to the provider.
vi.mock(import('@/config/comfyApi'), () => ({
  getComfyCloudBaseUrl: () => 'https://testcloud.comfy.org',
}))

const WorkspaceSwitcherPopoverStub = defineComponent({
  emits: ['select', 'create'],
  template: `
    <div>
      <button data-testid="stub-select-workspace" @click="$emit('select')" />
      <button data-testid="stub-create-workspace" @click="$emit('create')" />
    </div>
  `,
})

const SubscribeButtonStub = defineComponent({
  props: {
    label: { type: String, required: true },
  },
  template: '<button type="button">{{ label }}</button>',
})

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

function renderComponent(
  type: 'personal' | 'team' = 'personal',
  accountActionsOnly = false,
) {
  useTeamWorkspaceStore().initState = 'ready'
  Object.assign(useTeamWorkspaceStore(), {
    workspaceName: `${type === 'personal' ? 'Personal' : 'Team'} Workspace`,
  })
  Object.assign(useTeamWorkspaceStore(), {
    isInPersonalWorkspace: type === 'personal',
  })
  return render(CurrentUserPopoverWorkspace, {
    props: { accountActionsOnly },
    global: {
      plugins: [getActivePinia()!, i18n],
      stubs: {
        WorkspaceSwitcherPopover: WorkspaceSwitcherPopoverStub,
        SubscribeButton: SubscribeButtonStub,
        WorkspaceProfilePic: true,
        Divider: true,
      },
    },
  })
}

describe('CurrentUserPopoverWorkspace', () => {
  beforeEach(() => {
    useCurrentUser().userDisplayName = computed(() => 'Liz')
    useCurrentUser().userEmail = computed(() => 'liz@example.com')
    useCurrentUser().userPhotoUrl = computed(() => null)
    state.isCloud = true
    state.billingStatus = 'paid'
    state.canAccessSubscriptionFeatures = true
    state.isCancelled = false
    state.planSlug = 'pro-monthly'
    useBillingCapabilities().canTopUp = computed(() => false)
    useBillingCapabilities().topUpDenial = computed(() => 'not_workspace_owner')

    state.canManageSubscription = false
    state.canManageSubscriptionLifecycle = false
    state.canOpenPricingSurface = false

    state.shouldUseWorkspaceBilling = true
    vi.mocked(useFeatureFlags().flags).hostedBillingDestination = 'stripe'
    state.billingWebUrl = new URL('http://localhost:5174')
    const billingContext = useBillingContext()
    billingContext.billingStatus = computed(() => state.billingStatus)
    billingContext.canAccessSubscriptionFeatures = computed(
      () => state.canAccessSubscriptionFeatures,
    )
    billingContext.subscription = computed(
      () =>
        ({
          isActive: true,
          tier: null,
          duration: null,
          isCancelled: state.isCancelled,
          planSlug: state.planSlug,
          scheduledChange: null,
          renewalDate: null,
          endDate: null,
          hasFunds: true,
          agentHasFunds: true,
        }) satisfies SubscriptionInfo,
    )
    billingContext.balance = computed(
      () => ({ amountMicros: 100, currency: 'USD' }) satisfies BalanceInfo,
    )
    billingContext.isLoading = ref(false)
    billingContext.balanceReadFailed = computed(() => false)
    vi.mocked(useBillingContext).mockReturnValue(billingContext)
    const workspaceUI = vi.mocked(useAccountUI())
    workspaceUI.permissions = computed(() => ({
      canViewOtherMembers: false,
      canViewPendingInvites: false,
      canManageSubscription: receiveServerFact(
        'can_manage_subscription',
        state.canManageSubscription,
      ),
      canManageSubscriptionLifecycle: receiveServerFact(
        'can_manage_subscription',
        state.canManageSubscriptionLifecycle,
      ),
      canDowngradeToPersonal: false,
    }))
    workspaceUI.canReactivatePlan = computed(() => state.canReactivatePlan)
    workspaceUI.canOpenPricingSurface = computed(
      () => state.canOpenPricingSurface,
    )
    const billingRouting = vi.mocked(useBillingRouting())
    billingRouting.shouldUseWorkspaceBilling = computed(
      () => state.shouldUseWorkspaceBilling,
    )
  })

  it('toggles the workspace switcher panel from the selector row', async () => {
    const user = userEvent.setup()
    renderComponent()
    const trigger = screen.getByTestId('workspace-switcher-trigger')

    expect(
      screen.queryByTestId('workspace-switcher-panel'),
    ).not.toBeInTheDocument()
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog')

    await user.click(trigger)
    const panel = screen.getByRole('dialog')
    expect(panel).toBe(screen.getByTestId('workspace-switcher-panel'))
    expect(trigger).toHaveAttribute('aria-controls', panel.id)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')

    await user.click(trigger)
    expect(
      screen.queryByTestId('workspace-switcher-panel'),
    ).not.toBeInTheDocument()
  })

  it('closes the workspace switcher panel on Escape', async () => {
    const user = userEvent.setup()
    renderComponent()
    const trigger = screen.getByTestId('workspace-switcher-trigger')

    await user.click(trigger)
    await user.keyboard('{Escape}')

    expect(
      screen.queryByTestId('workspace-switcher-panel'),
    ).not.toBeInTheDocument()
  })

  it('dismisses the keyboard-opened workspace name tooltip on Escape', async () => {
    const user = userEvent.setup()
    renderComponent('team')

    await user.tab()
    expect(screen.getByTestId('workspace-switcher-trigger')).toHaveFocus()
    expect(await screen.findByTestId('tooltip-content')).toHaveTextContent(
      'Team Workspace',
    )

    await user.keyboard('{Escape}')

    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('shows a failed balance read as unavailable, not as 0 credits', () => {
    const billing = vi.mocked(useBillingContext)()
    billing.balance = computed(() => null)
    billing.balanceReadFailed = computed(() => true)

    renderComponent()

    expect(screen.getByTestId('credits-balance-unavailable')).toHaveTextContent(
      '—',
    )
    expect(screen.getByText("Couldn't load your balance.")).toBeInTheDocument()
  })

  it('tells a member who may not see the balance why it is missing', () => {
    Object.assign(useBillingCapabilities(), {
      canViewWorkspaceUsage: computed(() =>
        receiveServerFact('can_view_workspace_usage', false),
      ),
    })

    renderComponent()

    expect(screen.getByTestId('credits-balance-unavailable')).toHaveTextContent(
      '—',
    )
    expect(
      screen.getByText(
        'Only workspace owners and workspace admins can see the balance.',
      ),
    ).toBeInTheDocument()
  })

  it('does not report an unread balance as failed before any read failed', () => {
    const billing = vi.mocked(useBillingContext)()
    billing.balance = computed(() => null)

    renderComponent()

    expect(
      screen.queryByTestId('credits-balance-unavailable'),
    ).not.toBeInTheDocument()
  })

  it('keeps the skeleton, not the unavailable state, while billing loads', () => {
    const billing = vi.mocked(useBillingContext)()
    billing.balance = computed(() => null)
    billing.balanceReadFailed = computed(() => true)
    billing.isLoading = ref(true)

    renderComponent()

    expect(
      screen.queryByTestId('credits-balance-unavailable'),
    ).not.toBeInTheDocument()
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

  it('keeps account actions available without workspace context', () => {
    renderComponent('personal', true)

    expect(screen.getByTestId('user-settings-menu-item')).toBeInTheDocument()
    expect(screen.getByTestId('logout-menu-item')).toBeInTheDocument()
    expect(
      screen.queryByTestId('workspace-switcher-trigger'),
    ).not.toBeInTheDocument()
    expect(screen.queryByTestId('credits-info-button')).not.toBeInTheDocument()
    expect(
      screen.queryByTestId('workspace-settings-menu-item'),
    ).not.toBeInTheDocument()
    expect(useBillingContext().fetchBalance).not.toHaveBeenCalled()
  })

  it('closes the menu while sign-out is in progress', async () => {
    vi.mocked(useCurrentUser().handleSignOut).mockReturnValue(
      new Promise(() => {}),
    )
    const user = userEvent.setup()
    const { emitted } = renderComponent()

    await user.click(screen.getByTestId('logout-menu-item'))

    expect(useCurrentUser().handleSignOut).toHaveBeenCalledOnce()
    expect(emitted('close')).toHaveLength(1)
  })

  describe('create project entry', () => {
    it('is offered next to the workspace selector when projects are on', async () => {
      renderComponent()

      expect(
        await screen.findByRole('button', { name: 'New project' }),
      ).toBeInTheDocument()
    })

    it('is absent when the server says projects are off', async () => {
      vi.mocked(projectsApi.list).mockRejectedValueOnce(
        new WorkspaceApiError('refused', 403, 'projects_not_available'),
      )
      renderComponent()

      await screen.findByTestId('workspace-switcher-trigger')
      await waitFor(() => expect(projectsApi.list).toHaveBeenCalled())
      expect(
        screen.queryByRole('button', { name: 'New project' }),
      ).not.toBeInTheDocument()
    })

    it('is absent when only account actions are shown', () => {
      renderComponent('personal', true)

      expect(
        screen.queryByRole('button', { name: 'New project' }),
      ).not.toBeInTheDocument()
      expect(projectsApi.list).not.toHaveBeenCalled()
    })
  })

  describe('with a Desktop host session', () => {
    const signedIn = {
      status: 'signed_in',
      userId: 'host-user',
      workspaceId: 'ws-1',
    } as const
    const hostBridge = (canSwitch: boolean): DesktopHostAuthBridge => ({
      getState: async () => signedIn,
      getWorkspaceToken: async () => 'host-token',
      requestSignIn: async () => signedIn,
      signOut: async () => ({ status: 'signed_out' }),
      ...(canSwitch && { switchWorkspace: async () => signedIn }),
      onChanged: () => () => {},
    })

    afterEach(() => stopDesktopHostSession())

    it.for([
      { name: 'offers the switcher when Desktop can switch', canSwitch: true },
      { name: 'shows a fixed workspace on an older Desktop', canSwitch: false },
    ])('$name', async ({ canSwitch }) => {
      await startDesktopHostSession(hostBridge(canSwitch))
      renderComponent('team')

      expect(screen.queryByTestId('workspace-switcher-trigger') !== null).toBe(
        canSwitch,
      )
      expect(screen.queryByTestId('workspace-context-row') !== null).toBe(
        !canSwitch,
      )
    })
  })

  it('exposes the full workspace name on hover', async () => {
    const user = userEvent.setup()
    renderComponent('team')

    await user.hover(screen.getByTestId('workspace-switcher-trigger'))

    await waitFor(() => {
      expect(screen.getByTestId('tooltip-content')).toHaveTextContent(
        'Team Workspace',
      )
    })
  })

  it('closes the switcher panel after selecting a workspace', async () => {
    const user = userEvent.setup()
    renderComponent()

    await user.click(screen.getByTestId('workspace-switcher-trigger'))
    await user.click(screen.getByTestId('stub-select-workspace'))

    expect(
      screen.queryByTestId('workspace-switcher-panel'),
    ).not.toBeInTheDocument()
  })

  it('opens the create-workspace dialog and closes the popover on create', async () => {
    const user = userEvent.setup()
    const { emitted } = renderComponent()

    await user.click(screen.getByTestId('workspace-switcher-trigger'))
    await user.click(screen.getByTestId('stub-create-workspace'))

    expect(useWorkspaceDialogs().showCreateWorkspaceDialog).toHaveBeenCalled()
    expect(emitted('close')).toHaveLength(1)
    expect(
      screen.queryByTestId('workspace-switcher-panel'),
    ).not.toBeInTheDocument()
  })

  it('keeps a team workspace member read-only', () => {
    renderComponent('team')

    expect(screen.getByText('211')).toBeInTheDocument()
    expect(screen.queryByTestId('add-credits-button')).not.toBeInTheDocument()
    expect(
      screen.queryByTestId('plans-pricing-menu-item'),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByTestId('manage-plan-menu-item'),
    ).not.toBeInTheDocument()
  })

  /**
   * Plan selection stays in the app regardless of `hosted_billing_destination`:
   * billing-web's `/v1/pricing` has no personal/team tabs, cycle toggle, or
   * credit slider, so the avatar menu always opens the in-app table. Only a
   * Subscribe click inside that table (`useSubscriptionCheckout`) hands off
   * to billing-web, covered in its own suite.
   */
  it.for(['stripe', 'billing_web'] as const)(
    'always opens the in-app pricing table, never a tab, when the destination is %s',
    async (destination) => {
      const user = userEvent.setup()
      const open = vi.spyOn(window, 'open')
      state.canOpenPricingSurface = true
      vi.mocked(useFeatureFlags().flags).hostedBillingDestination = destination
      renderComponent('team')

      await user.click(screen.getByTestId('plans-pricing-menu-item'))

      expect(useSubscriptionDialog().showPricingTable).toHaveBeenCalledWith({
        reason: 'avatar_menu_plans',
      })
      expect(open).not.toHaveBeenCalled()
    },
  )

  it.for(['payment_failed', 'paused'] as const)(
    'keeps Manage plan available for an existing %s subscription',
    (billingStatus) => {
      state.billingStatus = billingStatus
      state.canAccessSubscriptionFeatures = false
      state.canManageSubscription = true

      renderComponent('team')

      expect(screen.getByTestId('manage-plan-menu-item')).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Subscribe' }),
      ).not.toBeInTheDocument()
    },
  )

  it('hides Manage plan and add-credits when payment_failed has no plan and top-up is denied', () => {
    state.billingStatus = 'payment_failed'
    state.canAccessSubscriptionFeatures = false
    state.canManageSubscription = true
    useBillingCapabilities().canSubscribeSelfServe = computed(() => true)
    state.planSlug = null

    renderComponent('team')

    expect(
      screen.queryByTestId('manage-plan-menu-item'),
    ).not.toBeInTheDocument()
    expect(screen.queryByTestId('add-credits-button')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Subscribe' }),
    ).not.toBeInTheDocument()
  })

  it('keeps Subscribe hidden on Local after switching to an unsubscribed workspace', async () => {
    state.isCloud = false
    state.canAccessSubscriptionFeatures = false
    state.canManageSubscription = true
    const { rerender } = renderComponent('personal')

    expect(
      screen.queryByRole('button', { name: 'Subscribe' }),
    ).not.toBeInTheDocument()

    Object.assign(useTeamWorkspaceStore(), { workspaceName: 'Team Workspace' })
    Object.assign(useTeamWorkspaceStore(), { isInPersonalWorkspace: false })
    await rerender({})

    expect(screen.getByTestId('workspace-switcher-trigger')).toHaveTextContent(
      'Team Workspace',
    )
    expect(
      screen.queryByRole('button', { name: 'Subscribe' }),
    ).not.toBeInTheDocument()
  })

  it('lets an owner add credits on Local without an active subscription', async () => {
    const user = userEvent.setup()
    state.isCloud = false
    state.canAccessSubscriptionFeatures = false
    useBillingCapabilities().canTopUp = computed(() => true)

    renderComponent('personal')

    await user.click(screen.getByTestId('add-credits-button'))

    expect(
      useBillingDialogs().showTopUpCreditsDialog,
    ).toHaveBeenCalledExactlyOnceWith({ source: 'avatar_menu_plans' })
  })

  it('offers add-credits alongside Subscribe for an unsubscribed Cloud owner', () => {
    state.canAccessSubscriptionFeatures = false
    useBillingCapabilities().canTopUp = computed(() => true)
    useBillingCapabilities().canSubscribeSelfServe = computed(() => true)
    state.canManageSubscription = true

    renderComponent('personal')

    expect(screen.getByTestId('add-credits-button')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Subscribe' }),
    ).toBeInTheDocument()
  })

  it('offers add-credits instead of the upgrade upsell on the Local free tier', () => {
    state.isCloud = false
    useBillingCapabilities().canTopUp = computed(() => true)

    renderComponent('personal')

    expect(screen.getByTestId('add-credits-button')).toBeInTheDocument()
  })

  it('hides add-credits when top-up is denied even though self-serve subscribe is allowed', () => {
    state.canAccessSubscriptionFeatures = false
    useBillingCapabilities().canTopUp = computed(() => false)
    useBillingCapabilities().canSubscribeSelfServe = computed(() => true)

    renderComponent('personal')

    expect(screen.queryByTestId('add-credits-button')).not.toBeInTheDocument()
  })

  it.for<{ denial: BillingTopUpDenial | undefined; reason: string }>([
    {
      denial: 'topup_purchases_paused',
      reason: "Buying credits isn't available right now. Try again later.",
    },
    {
      denial: 'payment_past_due',
      reason: 'Update your payment method to add credits.',
    },
    {
      denial: 'tier_not_self_serve',
      reason: "Adding credits isn't available for this workspace right now.",
    },
    {
      denial: undefined,
      reason: "Adding credits isn't available for this workspace right now.",
    },
  ])(
    'shows Add credits disabled with the reason for a $denial refusal',
    ({ denial, reason }) => {
      useBillingCapabilities().topUpDenial = computed(() => denial)

      renderComponent('team')

      const addCredits = screen.getByTestId('add-credits-button')
      expect(addCredits).toBeDisabled()
      expect(addCredits).toHaveAccessibleDescription(reason)
    },
  )

  it.for(['not_workspace_owner', 'not_a_member'] as const)(
    'hides Add credits for a %s refusal',
    (denial) => {
      useBillingCapabilities().topUpDenial = computed(() => denial)

      renderComponent('team')

      expect(screen.queryByTestId('add-credits-button')).not.toBeInTheDocument()
    },
  )

  it('keeps a past-due owner a way to update payment', async () => {
    const user = userEvent.setup()
    useBillingCapabilities().topUpDenial = computed(() => 'payment_past_due')
    useBillingCapabilities().paymentRecoveryAvailable =
      paymentRecoveryAvailableFact(true)

    renderComponent('team')

    await user.click(screen.getByRole('button', { name: 'Update payment' }))

    expect(useBillingContext().manageSubscription).toHaveBeenCalledOnce()
    expect(
      useTelemetry()?.trackPaymentRecoveryClicked,
    ).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ surface: 'workspace_popover' }),
    )
    expect(useBillingDialogs().showTopUpCreditsDialog).not.toHaveBeenCalled()
  })

  it('reports payment recovery only while the credits section is on screen', async () => {
    useBillingCapabilities().paymentRecoveryAvailable =
      paymentRecoveryAvailableFact(true)
    const { rerender } = renderComponent('team', true)

    expect(useTelemetry()?.trackPaymentRecoveryShown).not.toHaveBeenCalled()

    await rerender({ accountActionsOnly: false })

    expect(
      screen.getByRole('button', { name: 'Update payment' }),
    ).toBeInTheDocument()
    expect(
      useTelemetry()?.trackPaymentRecoveryShown,
    ).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ surface: 'workspace_popover' }),
    )
  })

  it('keeps Resubscribe hidden on Local for a cancelled plan', () => {
    state.isCloud = false
    state.isCancelled = true
    state.canManageSubscriptionLifecycle = true
    useBillingCapabilities().canReactivate = computed(() => true)

    renderComponent('team')

    expect(
      screen.queryByRole('button', { name: 'Resubscribe' }),
    ).not.toBeInTheDocument()
  })

  it.for([
    {
      name: 'allows a lifecycle manager to resubscribe a cancelled plan',
      canAccessSubscriptionFeatures: true,
      isCancelled: true,
      canManageSubscription: false,
      canManageSubscriptionLifecycle: true,
      canReactivate: true,
      canSubscribeSelfServe: false,
      canTopUp: false,
      action: 'Resubscribe',
      visible: true,
    },
    {
      name: 'does not let a subscription manager resubscribe a cancelled plan',
      canAccessSubscriptionFeatures: true,
      isCancelled: true,
      canManageSubscription: true,
      canManageSubscriptionLifecycle: false,
      canReactivate: false,
      canSubscribeSelfServe: false,
      canTopUp: false,
      action: 'Resubscribe',
      visible: false,
    },
    {
      name: 'does not resubscribe a cancelled plan when the server denies reactivation to a client-side owner',
      canAccessSubscriptionFeatures: true,
      isCancelled: true,
      canManageSubscription: true,
      canManageSubscriptionLifecycle: true,
      canReactivate: false,
      canSubscribeSelfServe: false,
      canTopUp: false,
      action: 'Resubscribe',
      visible: false,
    },
    {
      name: 'allows a subscription manager to subscribe an inaccessible plan',
      canAccessSubscriptionFeatures: false,
      isCancelled: false,
      canManageSubscription: true,
      canManageSubscriptionLifecycle: false,
      canReactivate: false,
      canSubscribeSelfServe: true,
      canTopUp: true,
      action: 'Subscribe',
      visible: true,
    },
    {
      name: 'does not let a lifecycle manager subscribe an inaccessible plan',
      canAccessSubscriptionFeatures: false,
      isCancelled: false,
      canManageSubscription: false,
      canManageSubscriptionLifecycle: true,
      canReactivate: true,
      canSubscribeSelfServe: false,
      canTopUp: false,
      action: 'Subscribe',
      visible: false,
    },
  ])(
    '$name',
    ({
      canAccessSubscriptionFeatures,
      isCancelled: isCanceled,
      canManageSubscription,
      canManageSubscriptionLifecycle,
      canReactivate,
      canSubscribeSelfServe,
      canTopUp,
      action,
      visible,
    }) => {
      state.canAccessSubscriptionFeatures = canAccessSubscriptionFeatures
      state.isCancelled = isCanceled
      state.canManageSubscription = canManageSubscription
      state.canManageSubscriptionLifecycle = canManageSubscriptionLifecycle
      state.canReactivatePlan = canReactivate
      useBillingCapabilities().canSubscribeSelfServe = computed(
        () => canSubscribeSelfServe,
      )
      useBillingCapabilities().canTopUp = computed(() => canTopUp)

      renderComponent('team')

      const subscribeAction = screen.queryByRole('button', { name: action })
      if (visible) {
        expect(subscribeAction).toBeInTheDocument()
      } else {
        expect(subscribeAction).not.toBeInTheDocument()
      }
    },
  )

  it('keeps billing controls and resubscribe available to a promoted owner', async () => {
    const user = userEvent.setup()
    state.isCancelled = true
    useBillingCapabilities().canTopUp = computed(() => true)
    state.canManageSubscription = true
    state.canManageSubscriptionLifecycle = true
    state.canReactivatePlan = true
    state.canOpenPricingSurface = true
    vi.mocked(useFeatureFlags().flags).hostedBillingDestination = 'billing_web'
    renderComponent('team')

    expect(screen.getByTestId('add-credits-button')).toBeInTheDocument()
    expect(screen.getByTestId('plans-pricing-menu-item')).toBeInTheDocument()
    expect(screen.getByTestId('manage-plan-menu-item')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Resubscribe' }))

    expect(useSubscriptionDialog().showPricingTable).toHaveBeenCalledOnce()
  })

  it('hides Plans & pricing on a sales-managed plan but keeps Manage plan', () => {
    // Server-resolved for Enterprise/unrecognized tiers: no self-serve
    // catalog, so canOpenPricingSurface resolves false while the plan is
    // still manageable through settings.
    state.canManageSubscription = true
    state.canOpenPricingSurface = false
    renderComponent('team')

    expect(
      screen.queryByTestId('plans-pricing-menu-item'),
    ).not.toBeInTheDocument()
    expect(screen.getByTestId('manage-plan-menu-item')).toBeInTheDocument()
  })

  it('hides Resubscribe for a cancelled sales-managed plan', () => {
    state.isCancelled = true
    state.canManageSubscription = true
    state.canManageSubscriptionLifecycle = true
    state.canReactivatePlan = false
    renderComponent('team')

    expect(
      screen.queryByRole('button', { name: 'Resubscribe' }),
    ).not.toBeInTheDocument()
  })

  it('reads the derived reactivate policy, not the raw server capability', () => {
    state.isCancelled = true
    state.canManageSubscriptionLifecycle = true
    state.canReactivatePlan = true

    renderComponent('personal')

    expect(
      screen.getByRole('button', { name: 'Resubscribe' }),
    ).toBeInTheDocument()
  })

  for (const workspaceType of ['personal', 'team'] as const) {
    it(`opens workspace plan management for a ${workspaceType} owner`, async () => {
      const user = userEvent.setup()
      state.canManageSubscription = true
      const { emitted } = renderComponent(workspaceType)

      const menuItem = screen.getByRole('button', {
        name: enMessages.subscription.managePlan,
      })
      expect(menuItem).toHaveTextContent(enMessages.subscription.managePlan)

      menuItem.focus()
      await user.keyboard('{Enter}')

      expect(useSettingsDialog().show).toHaveBeenCalledWith('workspace')
      expect(emitted('close')).toHaveLength(1)
    })
  }

  it('opens local Plan and Credits instead of Cloud pricing actions', async () => {
    state.isCloud = false
    state.canManageSubscription = true
    const user = userEvent.setup()
    const { emitted } = renderComponent()

    expect(
      screen.queryByTestId('plans-pricing-menu-item'),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByTestId('manage-plan-menu-item'),
    ).not.toBeInTheDocument()

    await user.click(
      screen.getByRole('button', {
        name: enMessages.subscription.plansAndCredits,
      }),
    )

    expect(useSettingsDialog().show).toHaveBeenCalledWith('workspace')
    expect(useSubscriptionDialog().showPricingTable).not.toHaveBeenCalled()
    expect(emitted('close')).toHaveLength(1)
  })

  it('hides local Plan and Credits without subscription management permission', () => {
    state.isCloud = false

    renderComponent()

    expect(
      screen.queryByTestId('plans-credits-menu-item'),
    ).not.toBeInTheDocument()
  })

  // Paired with the negative case above: on its own, "hidden without
  // permission" can pass vacuously if the item is missing for an unrelated
  // reason (e.g. a renamed/merged testid), so this asserts the item actually
  // renders once the only gating permission is granted.
  it('shows local Plan and Credits with subscription management permission', () => {
    state.isCloud = false
    state.canManageSubscription = true

    renderComponent()

    expect(screen.getByTestId('plans-credits-menu-item')).toBeInTheDocument()
  })

  // The pair above only varies the permission, so both cases would still pass
  // if the Local-only guard were dropped. This varies the distribution instead.
  it('hides local Plan and Credits on Cloud', () => {
    state.canManageSubscription = true

    renderComponent()

    expect(
      screen.queryByTestId('plans-credits-menu-item'),
    ).not.toBeInTheDocument()
  })

  describe('credits flyout payment processing', () => {
    const PROCESSING_LINE = "Payment processing. You don't need to pay again."

    function serveCheckout(checkoutState: HostedTopupCheckout['state']) {
      vi.spyOn(billingApi, 'listTopupCheckouts').mockResolvedValue({
        checkouts: [
          {
            amount_cents: 2500,
            created_at: '2026-10-20T00:00:00Z',
            session_id: 'cs_bank',
          },
        ],
        next_cursor: null,
      })
      vi.spyOn(billingApi, 'getTopupCheckout').mockResolvedValue({
        amount_cents: 2500,
        payment_amount_cents: 2500,
        session_id: 'cs_bank',
        state: checkoutState,
      })
    }

    beforeEach(() => {
      useBillingCapabilities().canTopUp = computed(() => true)
    })

    it('does not read checkouts while unified billing settings are off', () => {
      const list = vi.spyOn(billingApi, 'listTopupCheckouts')
      renderComponent()

      expect(screen.getByTestId('add-credits-button')).toBeInTheDocument()
      expect(screen.queryByText(PROCESSING_LINE)).not.toBeInTheDocument()
      expect(list).not.toHaveBeenCalled()
    })

    it('shows the processing line from the checkout state', async () => {
      vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = true
      serveCheckout('payment_processing')
      renderComponent()

      expect(await screen.findByText(PROCESSING_LINE)).toBeInTheDocument()
      expect(billingApi.getTopupCheckout).toHaveBeenCalledWith('cs_bank')
    })

    it('leaves the line out when the checkout is still open', async () => {
      vi.mocked(useFeatureFlags().flags).unifiedBillingSettingsEnabled = true
      serveCheckout('open')
      renderComponent()

      await waitFor(() =>
        expect(billingApi.getTopupCheckout).toHaveBeenCalledWith('cs_bank'),
      )
      await setImmediate()
      expect(screen.queryByText(PROCESSING_LINE)).not.toBeInTheDocument()
    })
  })
})
