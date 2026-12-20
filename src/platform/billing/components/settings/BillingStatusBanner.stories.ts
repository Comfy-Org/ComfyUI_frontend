import type { Meta, StoryObj } from '@storybook/vue3-vite'

import type { SubscriptionInfo } from '@/platform/billing/composables/types'
import { i18n } from '@/i18n'
import type { BillingContextMockState } from '@/storybook/mocks/useBillingContext'
import { setBillingContextMock } from '@/storybook/mocks/useBillingContext'
import {
  setBillingCapabilitiesMock,
  setCanSubscribeSelfServeMock,
  setCanTopUpMock,
  setBillingNoticePlanMock,
} from '@/storybook/mocks/useBillingCapabilities'
import type { WorkspaceUIMockState } from '@/storybook/mocks/useBillingUI'
import { setWorkspaceUIMock } from '@/storybook/mocks/useBillingUI'

import BillingStatusBanner from './BillingStatusBanner.vue'

const meta: Meta<typeof BillingStatusBanner> = {
  title: 'Platform/Workspace/BillingStatusBanner',
  component: BillingStatusBanner,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The single billing banner slot for team and personal plans, showing at most one state in priority order: paused, payment declined, out of credits, ending. Each story drives the real deriveBillingStatusBanner through the stubbed billing context, so these are states the backend can emit. The amber triangle marks action-needed states; the muted circle is reserved for the informational plan-ends notice (DES-380). The banner is cloud-only and isCloud is compile-time, so run DISTRIBUTION=cloud pnpm storybook or every story renders empty.',
      },
    },
  },
  argTypes: {
    section: {
      control: 'select',
      options: ['planCredits', 'members', 'allowlist', 'billing'],
    },
  },
}

export default meta
type Story = StoryObj<typeof BillingStatusBanner>

const RENEWAL_DATE = '2026-08-01T00:00:00Z'
const PLAN_END_DATE = '2026-08-01T00:00:00Z'

const teamSubscription: SubscriptionInfo = {
  isActive: true,
  tier: null,
  duration: 'MONTHLY',
  planSlug: 'team-monthly',
  scheduledChange: null,
  renewalDate: RENEWAL_DATE,
  endDate: null,
  isCancelled: false,
  hasFunds: true,
  agentHasFunds: true,
}

const funded = teamSubscription
const exhausted: SubscriptionInfo = { ...teamSubscription, hasFunds: false }
const canceled: SubscriptionInfo = {
  ...teamSubscription,
  isCancelled: true,
  endDate: PLAN_END_DATE,
}

const owner: Partial<WorkspaceUIMockState> = {}
const member: Partial<WorkspaceUIMockState> = {
  canManageSubscription: false,
  canManageSubscriptionLifecycle: false,
}

function story(
  billing: Partial<BillingContextMockState>,
  workspace: Partial<WorkspaceUIMockState>,
  capabilities: {
    canTopUp?: boolean
    canSubscribeSelfServe?: boolean
    canOpenPlans?: boolean
  } = {},
): Story {
  const canManageSubscription = workspace.canManageSubscription ?? true
  const served = {
    canTopUp: true,
    canSubscribeSelfServe: false,
    canOpenPlans: canManageSubscription,
    ...capabilities,
  }
  return {
    beforeEach() {
      i18n.global.locale.value = 'en'
      setBillingContextMock({ isTeamPlan: true, ...billing })
      setBillingNoticePlanMock({
        isTeamPlan: billing.isTeamPlan ?? true,
        ...billing.subscription,
      })
      setWorkspaceUIMock(workspace)
      setBillingCapabilitiesMock({
        canManageSubscription,
        canOpenPlans: served.canOpenPlans,
      })
      setCanTopUpMock(served.canTopUp)
      setCanSubscribeSelfServeMock(served.canSubscribeSelfServe)
    },
  }
}

export const PausedOwner: Story = story(
  {
    subscription: funded,
    canAccessSubscriptionFeatures: false,
    billingStatus: 'paused',
    subscriptionStatus: 'active',
  },
  owner,
)

export const PausedMember: Story = story(
  {
    subscription: funded,
    canAccessSubscriptionFeatures: false,
    billingStatus: 'paused',
    subscriptionStatus: 'active',
  },
  member,
  { canTopUp: false },
)

export const PaymentDeclined: Story = story(
  {
    subscription: funded,
    canAccessSubscriptionFeatures: false,
    billingStatus: 'payment_failed',
    subscriptionStatus: 'active',
    renewalDate: RENEWAL_DATE,
  },
  owner,
)

export const PaymentDeclinedNoDate: Story = story(
  {
    subscription: funded,
    canAccessSubscriptionFeatures: false,
    billingStatus: 'payment_failed',
    subscriptionStatus: 'active',
  },
  owner,
)

export const OutOfCreditsOwner: Story = story(
  {
    subscription: exhausted,
    canAccessSubscriptionFeatures: true,
    billingStatus: 'paid',
    subscriptionStatus: 'active',
    renewalDate: RENEWAL_DATE,
  },
  owner,
)

export const OutOfCreditsMember: Story = story(
  {
    subscription: exhausted,
    canAccessSubscriptionFeatures: true,
    billingStatus: 'paid',
    subscriptionStatus: 'active',
    renewalDate: RENEWAL_DATE,
  },
  member,
  { canTopUp: false },
)

export const EndingOwner: Story = story(
  {
    subscription: canceled,
    canAccessSubscriptionFeatures: true,
    billingStatus: 'paid',
    subscriptionStatus: 'canceled',
  },
  owner,
)

export const EndingMember: Story = story(
  {
    subscription: canceled,
    canAccessSubscriptionFeatures: true,
    billingStatus: 'paid',
    subscriptionStatus: 'canceled',
  },
  member,
  { canTopUp: false },
)

export const EndingPromotedOwner: Story = story(
  {
    subscription: canceled,
    canAccessSubscriptionFeatures: true,
    billingStatus: 'paid',
    subscriptionStatus: 'canceled',
  },
  { canManageSubscriptionLifecycle: true },
)

export const PlanChangeOwner: Story = story(
  {
    subscription: {
      ...teamSubscription,
      scheduledChange: {
        plan_slug: 'enterprise-monthly',
        effective_at: PLAN_END_DATE,
        team_credit_stop: null,
      },
    },
    canAccessSubscriptionFeatures: true,
    billingStatus: 'paid',
    subscriptionStatus: 'active',
  },
  owner,
)

const TEN_DAYS_MS = 10 * 24 * 60 * 60 * 1000

const enterpriseEnding: Partial<BillingContextMockState> = {
  subscription: {
    ...canceled,
    tier: 'ENTERPRISE',
    endDate: new Date(Date.now() + TEN_DAYS_MS).toISOString(),
  },
  isTeamPlan: false,
  canAccessSubscriptionFeatures: true,
  billingStatus: 'paid',
  subscriptionStatus: 'canceled',
}

export const EndingEnterpriseOwner: Story = story(enterpriseEnding, owner)

export const EndingEnterpriseMember: Story = story(enterpriseEnding, member)

const endedTeam: Partial<BillingContextMockState> = {
  subscription: {
    ...canceled,
    tier: 'PRO',
    hasFunds: false,
    endDate: '2026-09-12T12:00:00Z',
  },
  canAccessSubscriptionFeatures: false,
  billingStatus: 'inactive',
  subscriptionStatus: 'ended',
}

export const PlanEndedOwner: Story = story(endedTeam, owner)

export const PlanEndedMember: Story = story(endedTeam, member, {
  canTopUp: false,
})

const endedEnterprise: Partial<BillingContextMockState> = {
  ...endedTeam,
  subscription: { ...endedTeam.subscription!, tier: 'ENTERPRISE' },
  isTeamPlan: false,
}

export const PlanEndedEnterpriseOwner: Story = story(endedEnterprise, owner)

export const PlanEndedEnterpriseMember: Story = story(endedEnterprise, member)

const personalOwner: Partial<WorkspaceUIMockState> = {
  workspaceType: 'personal',
}

function personalPlan(
  subscription: SubscriptionInfo,
  billing: Partial<BillingContextMockState>,
): Partial<BillingContextMockState> {
  return {
    ...billing,
    subscription: { ...subscription, tier: 'PRO', planSlug: 'pro-monthly' },
    isTeamPlan: false,
  }
}

export const OutOfCreditsPersonal: Story = story(
  personalPlan(exhausted, {
    canAccessSubscriptionFeatures: true,
    billingStatus: 'paid',
    subscriptionStatus: 'active',
    renewalDate: RENEWAL_DATE,
  }),
  personalOwner,
)

export const EndingPersonal: Story = story(
  personalPlan(canceled, {
    canAccessSubscriptionFeatures: true,
    billingStatus: 'paid',
    subscriptionStatus: 'canceled',
  }),
  personalOwner,
)

export const PlanEndedPersonal: Story = story(
  personalPlan(endedTeam.subscription!, {
    canAccessSubscriptionFeatures: false,
    billingStatus: 'inactive',
    subscriptionStatus: 'ended',
  }),
  personalOwner,
)
