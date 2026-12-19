import type {
  BillingPlansResponse,
  BillingStatusResponse,
  ErrorResponse,
  PreviewSubscribeResponse,
} from '@comfyorg/ingest-types'

import type { RemoteConfig } from '@/platform/remoteConfig/types'

import { createPlan } from '@e2e/fixtures/data/billingPlans'

export const PLAN_CHANGE_FEATURES = {
  billing_control_enabled: true,
} satisfies RemoteConfig

export const PLAN_CHANGE_SETTINGS = {
  'Comfy.TutorialCompleted': true,
}

const STANDARD_ANNUAL_PLAN = createPlan({
  slug: 'standard-annual',
  tier: 'STANDARD',
  duration: 'ANNUAL',
  priceCents: 19_200,
  monthlyCredits: 4_200,
})

const CREATOR_ANNUAL_PLAN = createPlan({
  slug: 'creator-annual',
  tier: 'CREATOR',
  duration: 'ANNUAL',
  priceCents: 33_600,
  monthlyCredits: 7_400,
  maxSeats: 5,
})

export const ACTIVE_STANDARD_ANNUAL_STATUS = {
  is_active: true,
  subscription_status: 'active',
  subscription_tier: 'STANDARD',
  subscription_duration: 'ANNUAL',
  plan_slug: STANDARD_ANNUAL_PLAN.slug,
  billing_rail: 'stripe',
  billing_status: 'paid',
  has_funds: true,
  renewal_date: '2099-02-20T00:00:00Z',
  ended_at: null,
  team_credit_stop: null,
  scheduled_change: null,
  next_charge: null,
  max_seats: 1,
  occupied_seats: 1,
} satisfies BillingStatusResponse

export const STANDARD_TO_CREATOR_PLANS = {
  current_plan_slug: STANDARD_ANNUAL_PLAN.slug,
  plans: [STANDARD_ANNUAL_PLAN, CREATOR_ANNUAL_PLAN],
} satisfies BillingPlansResponse

export const CREATOR_UPGRADE_QUOTE = {
  allowed: true,
  transition_type: 'upgrade',
  effective_at: '2026-09-16T00:00:00Z',
  is_immediate: true,
  cost_today_cents: 14_400,
  cost_next_period_cents: CREATOR_ANNUAL_PLAN.price_cents,
  credits_today_cents:
    CREATOR_ANNUAL_PLAN.credits_cents - STANDARD_ANNUAL_PLAN.credits_cents,
  credits_next_period_cents: CREATOR_ANNUAL_PLAN.credits_cents,
  current_plan: {
    slug: STANDARD_ANNUAL_PLAN.slug,
    tier: STANDARD_ANNUAL_PLAN.tier,
    duration: STANDARD_ANNUAL_PLAN.duration,
    price_cents: STANDARD_ANNUAL_PLAN.price_cents,
    credits_cents: STANDARD_ANNUAL_PLAN.credits_cents,
    seat_summary: STANDARD_ANNUAL_PLAN.seat_summary,
    period_end: '2099-02-20T00:00:00Z',
  },
  new_plan: {
    slug: CREATOR_ANNUAL_PLAN.slug,
    tier: CREATOR_ANNUAL_PLAN.tier,
    duration: CREATOR_ANNUAL_PLAN.duration,
    price_cents: CREATOR_ANNUAL_PLAN.price_cents,
    credits_cents: CREATOR_ANNUAL_PLAN.credits_cents,
    seat_summary: CREATOR_ANNUAL_PLAN.seat_summary,
  },
} satisfies PreviewSubscribeResponse

export const BILLING_RECONCILIATION_REQUIRED = {
  code: 'BILLING_RECONCILIATION_REQUIRED',
  message:
    "Your workspace's billing needs a fix from our team. Contact support to change your plan.",
} satisfies ErrorResponse
