<template>
  <CheckoutTransitionConfirm
    :preview-data
    :plan
    :current-plan-name="currentTierName"
    :copy
    :locale
    :subscription-loaded="subscription !== null"
    :is-loading
    :action-url
    :authentication-state
    :reconciliation-operation-id
    :payment-cancelable
    :canceling-payment
    :cancel-payment-error
    @cancel-payment="emit('cancelPayment')"
    @confirm="emit('confirm', $event)"
    @back="emit('back')"
  >
    <template #notice>
      <ProjectChangeNotice class="mt-4" :change="previewData.project_change" />
    </template>
  </CheckoutTransitionConfirm>
</template>

<script setup lang="ts">
import { CheckoutTransitionConfirm } from '@comfyorg/account-ui/billing/checkout'
import type {
  BillingAuthenticationState,
  PreviewSubscribeResponse,
} from '@comfyorg/billing-core'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import ProjectChangeNotice from '@/platform/billing/components/ProjectChangeNotice.vue'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useCheckoutCopy } from '@/platform/billing/composables/useCheckoutCopy'
import type { TeamPlanSelection } from '@/platform/billing/subscription/constants/teamPlanCreditStops'
import type { IngestSubscriptionTier } from '@/platform/billing/subscription/constants/tierPricing'
import {
  getTierCredits,
  toTierKey,
} from '@/platform/billing/subscription/constants/tierPricing'

const {
  previewData,
  isLoading = false,
  teamPlan = null,
  actionUrl = null,
  authenticationState = null,
  reconciliationOperationId = null,
  paymentCancelable = false,
  cancelingPayment = false,
  cancelPaymentError = null,
} = defineProps<{
  previewData: PreviewSubscribeResponse
  isLoading?: boolean
  /** Set for a team credit-commit change: plan name + refill credits come from
   *  the selected slider stop; all proration money stays driven by previewData. */
  teamPlan?: TeamPlanSelection | null
  actionUrl?: string | null
  authenticationState?: BillingAuthenticationState | null
  reconciliationOperationId?: string | null
  paymentCancelable?: boolean
  cancelingPayment?: boolean
  cancelPaymentError?: string | null
}>()

const emit = defineEmits<{
  confirm: [confirmReactivation: boolean]
  back: []
  cancelPayment: []
}>()

const { locale, t, te } = useI18n()
const { copy } = useCheckoutCopy()
const { subscription } = useBillingContext()

function formatTierName(tier: string): string {
  const nameKey = `subscription.tiers.${tier.toLowerCase()}.name`
  if (te(nameKey)) return t(nameKey)
  return tier
    .toLowerCase()
    .split(/[_-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

// Lowercasing the tier is not a catalog lookup: FOUNDERS_EDITION keys as
// 'founder', and TEAM/ENTERPRISE/unrecognized tiers key as nothing at all.
function tierMonthlyCredits(tier: string): number {
  const tierKey = toTierKey(tier as IngestSubscriptionTier)
  return tierKey ? (getTierCredits(tierKey) ?? 0) : 0
}

const plan = computed(() =>
  teamPlan
    ? {
        name: t('subscription.teamPlan.name'),
        monthlyCredits: teamPlan.credits,
      }
    : {
        name: formatTierName(previewData.new_plan.tier),
        monthlyCredits: tierMonthlyCredits(previewData.new_plan.tier),
      },
)

const currentTierName = computed(() => {
  const tier = previewData.current_plan?.tier
  if (!tier) return ''
  return tier.toUpperCase() === 'TEAM'
    ? t('subscription.teamPlan.name')
    : formatTierName(tier)
})
</script>
