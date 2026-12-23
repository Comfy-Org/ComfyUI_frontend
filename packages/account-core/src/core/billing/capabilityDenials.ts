import { z } from 'zod'

export type CapabilityDenialReason =
  | 'not_a_member'
  | 'not_workspace_owner'
  | 'tier_not_self_serve'
  | 'subscription_not_started'
  | 'subscription_change_in_progress'
  | 'subscription_status_unrecognized'
  | 'not_original_owner'
  | 'creator_only_provisioning'
  | 'payment_past_due'
  | 'topup_purchases_paused'
  | 'free_plan'
  | 'no_subscription'
  | 'subscription_ended'
  | 'billing_operation_in_progress'
  | 'billing_operation_parked'
  | 'cancellation_scheduled'
  | 'cancellation_not_scheduled'
  | 'workspace_sso_attached'
  | 'personal_workspace'
  | 'plan_not_ended'
  | 'membership_managed_by_directory'
  | 'personal_workspace_creator'
  | 'workspace_creator'
  | 'workspace_owner'
  | 'only_owner'
  | 'billing_state_unknown'
  | 'free_tier_exhausted'
  | 'invite_capacity_reached'
  | 'manual_block'
  | 'no_funds'
  | 'no_revertible_scheduled_change'
  | 'no_upgrade_available'
  | 'partner_governance_not_entitled'
  | 'plan_ending'
  | 'plan_not_enterprise'
  | 'project_cap_exceeded'
  | 'rollout_disabled'
  | 'sales_managed'
  | 'sales_managed_plan'
  | 'subscription_inactive'
  | 'usage_attribution_unavailable'
  | 'user_cap_exceeded'
  | 'workspace_cap_exceeded'
  | 'unspecified'

const KNOWN_REASONS: Readonly<
  Record<Exclude<CapabilityDenialReason, 'unspecified'>, true>
> = {
  not_a_member: true,
  not_workspace_owner: true,
  tier_not_self_serve: true,
  subscription_not_started: true,
  subscription_change_in_progress: true,
  subscription_status_unrecognized: true,
  not_original_owner: true,
  creator_only_provisioning: true,
  payment_past_due: true,
  topup_purchases_paused: true,
  free_plan: true,
  no_subscription: true,
  subscription_ended: true,
  billing_operation_in_progress: true,
  billing_operation_parked: true,
  cancellation_scheduled: true,
  cancellation_not_scheduled: true,
  workspace_sso_attached: true,
  personal_workspace: true,
  plan_not_ended: true,
  membership_managed_by_directory: true,
  personal_workspace_creator: true,
  workspace_creator: true,
  workspace_owner: true,
  only_owner: true,
  billing_state_unknown: true,
  free_tier_exhausted: true,
  invite_capacity_reached: true,
  manual_block: true,
  no_funds: true,
  no_revertible_scheduled_change: true,
  no_upgrade_available: true,
  partner_governance_not_entitled: true,
  plan_ending: true,
  plan_not_enterprise: true,
  project_cap_exceeded: true,
  rollout_disabled: true,
  sales_managed: true,
  sales_managed_plan: true,
  subscription_inactive: true,
  usage_attribution_unavailable: true,
  user_cap_exceeded: true,
  workspace_cap_exceeded: true,
}

export type CapabilityDenials = Readonly<
  Partial<Record<string, CapabilityDenialReason>>
>

const DeniedReasonsSchema = z.record(z.string(), z.string()).optional()

export function decodeCapabilityDenials(raw: unknown): CapabilityDenials {
  const parsed = DeniedReasonsSchema.safeParse(raw)
  if (!parsed.success || parsed.data === undefined) return {}

  const denials: Record<string, CapabilityDenialReason> = {}
  for (const [capability, reason] of Object.entries(parsed.data)) {
    denials[capability] = Object.hasOwn(KNOWN_REASONS, reason)
      ? (reason as CapabilityDenialReason)
      : 'unspecified'
  }
  return denials
}
