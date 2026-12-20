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

/**
 * The single billing banner slot for team and personal plans (FE-1246), rendered in
 * priority order: paused > payment declined > out of credits > ending. At most
 * one state shows at a time. Each story drives the real `deriveBillingStatusBanner`
 * through the stubbed billing context, so these are the states the backend can
 * actually emit — not hand-set banner kinds.
 *
 * The amber triangle-alert marks action-needed states; the muted circle-alert is
 * reserved for the informational "plan ends" notice (DES-380 severity rule).
 *
 * RUN WITH `DISTRIBUTION=cloud pnpm storybook`. The banner is cloud-only, and
 * `isCloud` is compile-time, so under a plain `pnpm storybook` every story below
 * renders empty.
 */
const meta: Meta<typeof BillingStatusBanner> = {
  title: 'Platform/Workspace/BillingStatusBanner',
  component: BillingStatusBanner,
  parameters: { layout: 'fullscreen' },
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

/**
 * Stripe suspended the subscription. The backend folds billing_status into
 * is_active, so a paused workspace always reports `is_active: false` — the
 * pairing these stories pin.
 */
export const PausedOwner: Story = story(
  {
    subscription: funded,
    canAccessSubscriptionFeatures: false,
    billingStatus: 'paused',
    subscriptionStatus: 'active',
  },
  owner,
)

/** Members get an admin-directed notice and no action. */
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

/**
 * A failed charge with Stripe still retrying. Owner-only, and `is_active: false`
 * for the same reason paused is — payment_failed also denies spend.
 */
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

/** Payment declined before a renewal date is known. */
export const PaymentDeclinedNoDate: Story = story(
  {
    subscription: funded,
    canAccessSubscriptionFeatures: false,
    billingStatus: 'payment_failed',
    subscriptionStatus: 'active',
  },
  owner,
)

/** Shared team credits exhausted. Session-dismissible. */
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

/** Members can't top up, so they get contact-admin copy and no Add credits. */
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

/** Canceled but still active until the period end. Informational. */
export const EndingOwner: Story = story(
  {
    subscription: canceled,
    canAccessSubscriptionFeatures: true,
    billingStatus: 'paid',
    subscriptionStatus: 'canceled',
  },
  owner,
)

/** Members see the end date without an action. */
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

/** A plan change is scheduled for the next period. Informational. */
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

/** An Enterprise end date stays quiet until it is two weeks out. */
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

/** The plan is over. Ships without the billing control flag. */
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

/** Personal plans get first-person copy and no member version. */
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

/** Resubscribe opens the pricing table on Personal plans. */
export const PlanEndedPersonal: Story = story(
  personalPlan(endedTeam.subscription!, {
    canAccessSubscriptionFeatures: false,
    billingStatus: 'inactive',
    subscriptionStatus: 'ended',
  }),
  personalOwner,
)
