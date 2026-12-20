import { onTestFinished, vi } from 'vitest'
import { computed, toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import type { BillingCapabilitiesRead } from '@comfyorg/billing-core'

import { receiveServerFact } from '@/platform/serverFacts/serverFact'
import type { ServedNoticePlan } from '@/platform/billing/composables/__mocks__/servedBillingNotices'
import {
  servedBillingNoticeAudience,
  servedEndingNoticeStartsAt,
} from '@/platform/billing/composables/__mocks__/servedBillingNotices'
import type { useBillingCapabilities as realUseBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'

const defaults: ReturnType<typeof realUseBillingCapabilities> = {
  canTopUp: computed(() => true),
  canViewWorkspaceUsage: computed(() =>
    receiveServerFact('can_view_workspace_usage', true),
  ),
  topUpDenial: computed(() => undefined),
  canManageBilling: computed(() =>
    receiveServerFact('can_manage_billing', true),
  ),
  canSubscribeSelfServe: computed(() => false),
  canOpenPlans: computed(() => receiveServerFact('can_open_plans', false)),
  openPlansDenial: computed(() =>
    receiveServerFact('denied_reasons.can_open_plans', undefined),
  ),
  canCancel: computed(() => false),
  canReactivate: computed(() => false),
  canRevertScheduledChange: computed(() =>
    receiveServerFact('can_revert_scheduled_change', false),
  ),
  canChangeSeats: computed(() => false),
  canManageMembers: computed(() =>
    receiveServerFact('can_manage_members', false),
  ),
  canInviteMembers: computed(() =>
    receiveServerFact('can_invite_members', false),
  ),
  canDeleteWorkspace: computed(() =>
    receiveServerFact('can_delete_workspace', false),
  ),
  deleteWorkspaceDenial: computed(() => undefined),
  canEditWorkspace: computed(() =>
    receiveServerFact('can_edit_workspace', true),
  ),
  canLeaveWorkspace: computed(() =>
    receiveServerFact('can_leave_workspace', false),
  ),
  leaveWorkspaceDenial: computed(() => undefined),
  canManageSubscription: computed(() =>
    receiveServerFact('can_manage_subscription', false),
  ),
  canDowngradeToPersonal: computed(() => false),
  canManageAutoTopUp: computed(() =>
    receiveServerFact('can_manage_auto_top_up', false),
  ),
  canViewAutoTopUpCard: computed(() =>
    receiveServerFact('can_view_auto_top_up', false),
  ),
  canViewAutoTopUpMemberNotice: computed(() =>
    receiveServerFact('can_view_auto_top_up_member_notice', false),
  ),
  canViewProjectsOwnerNotice: computed(() =>
    receiveServerFact('can_view_projects_owner_notice', false),
  ),
  autoTopUpEnabled: computed(() =>
    receiveServerFact('auto_top_up_enabled', false),
  ),
  autoTopUpSetup: computed(() => null),
  autoTopUpMemberView: autoTopUpMemberViewFact(null),
  canSetBudgets: computed(() => receiveServerFact('can_set_budgets', false)),
  canRunWorkflows: computed(() => false),
  planKind: computed(() => receiveServerFact('plan_kind', null)),
  paymentRecoveryAvailable: computed(() =>
    receiveServerFact('payment_recovery_available', false),
  ),
  hasParkedBillingOperation: computed(() =>
    receiveServerFact('has_parked_billing_operation', false),
  ),
  billingNoticeAudience: billingNoticeAudienceFact(null),
  endingNoticeStartsAt: endingNoticeStartsAtFact(null),
  runWorkflowsDenial: runWorkflowsDenialFact(undefined),
  runDeniedPaymentPastDue: computed(() => false),
  isReady: computed(() => true),
  hasResolvedCapabilities: computed(() => true),
  snapshotAuthoritative: computed(() => true),
  initialize: vi.fn(async () => undefined),
  refresh: vi.fn(async () => undefined),
}

const capabilities = { ...defaults }

export function canManageBillingFact(granted: boolean) {
  return computed(() => receiveServerFact('can_manage_billing', granted))
}

export function canOpenPlansFact(granted: boolean) {
  return computed(() => receiveServerFact('can_open_plans', granted))
}

export function canManageAutoTopUpFact(granted: boolean) {
  return computed(() => receiveServerFact('can_manage_auto_top_up', granted))
}

export function autoTopUpEnabledFact(enabled: boolean) {
  return computed(() => receiveServerFact('auto_top_up_enabled', enabled))
}

export function autoTopUpMemberViewFact(
  view: MaybeRefOrGetter<
    BillingCapabilitiesRead['auto_top_up_member_view'] | null
  >,
) {
  return computed(() =>
    receiveServerFact('auto_top_up_member_view', toValue(view) ?? null),
  )
}

export function paymentRecoveryAvailableFact(
  available: MaybeRefOrGetter<boolean>,
) {
  return computed(() =>
    receiveServerFact('payment_recovery_available', toValue(available)),
  )
}

export function billingNoticeAudienceFact(
  audience: MaybeRefOrGetter<'none' | 'team' | 'personal' | null>,
) {
  return computed(() =>
    receiveServerFact('billing_notice_audience', toValue(audience)),
  )
}

export function endingNoticeStartsAtFact(
  startsAt: MaybeRefOrGetter<string | null>,
) {
  return computed(() =>
    receiveServerFact('ending_notice_starts_at', toValue(startsAt)),
  )
}

export function runWorkflowsDenialFact(
  denial: MaybeRefOrGetter<string | undefined>,
) {
  return computed(() =>
    receiveServerFact('denied_reasons.can_run_workflows', toValue(denial)),
  )
}

export function runDeniedPaymentPastDueFact(
  deniedPastDue: MaybeRefOrGetter<boolean>,
) {
  return computed(() => toValue(deniedPastDue))
}

/** Serves the billing notice facts the way billing-api answers for `plan`. */
export function serveBillingNotices(plan: () => ServedNoticePlan) {
  capabilities.billingNoticeAudience = billingNoticeAudienceFact(() =>
    servedBillingNoticeAudience(plan()),
  )
  capabilities.endingNoticeStartsAt = endingNoticeStartsAtFact(() =>
    servedEndingNoticeStartsAt(plan()),
  )
}

export const useBillingCapabilities = vi.fn(() => {
  onTestFinished(() => {
    Object.assign(capabilities, defaults)
  })
  return capabilities
})
