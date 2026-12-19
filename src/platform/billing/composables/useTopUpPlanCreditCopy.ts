import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { AddCreditsPlanLine } from '@comfyorg/account-core/billing'
import type { PlanRequiredNote } from '@comfyorg/account-ui/billing'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { planCreditLine } from '@/platform/billing/topUpPlanCreditLine'
import type { PlanCreditLine } from '@/platform/billing/topUpPlanCreditLine'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useFreeTierQuota } from '@/platform/billing/subscription/composables/useFreeTierQuota'
import { isCloud } from '@/platform/distribution/types'

export const TOP_UP_PLAN_CREDIT_LINE_KEYS = {
  planRequiredFreeRuns: 'credits.topUp.planRequiredFreeRuns',
  planRequiredSubscribe: 'credits.topUp.planRequiredSubscribe',
  planRequiredResubscribe: 'credits.topUp.planRequiredResubscribe',
  planRequiredContactSales: 'credits.topUp.planRequiredContactSales',
} as const

const ADD_CREDITS_LINES = {
  planRequiredFreeRuns: 'free_runs',
  planRequiredSubscribe: 'no_plan',
  planRequiredResubscribe: 'ended',
  planRequiredContactSales: 'ended_sales_managed',
} as const satisfies Record<PlanCreditLine, AddCreditsPlanLine>

/** Which plan-required line applies on Cloud, or null when none does. */
export function usePlanCreditLine() {
  const { isInitialized, subscriptionState } = useBillingContext()
  const { canTopUp, planKind } = useBillingCapabilities()
  const { available: freeRunsRemaining } = useFreeTierQuota()
  const { flags } = useFeatureFlags()

  return computed(() =>
    planCreditLine({
      isCloud,
      isBillingInitialized: isInitialized.value,
      canTopUp: canTopUp.value,
      subscriptionState: subscriptionState.value,
      planKind: flags.billingNewUxEnabled ? planKind.value : null,
      freeRunsRemaining: freeRunsRemaining.value,
    }),
  )
}

/** The plan-required Add credits line, or null when it does not apply. */
export function useTopUpPlanCreditCopy() {
  const { t } = useI18n()
  const line = usePlanCreditLine()
  return computed(() =>
    line.value === null ? null : t(TOP_UP_PLAN_CREDIT_LINE_KEYS[line.value]),
  )
}

const PLAN_CALLOUT_KEYS = {
  planRequiredSubscribe: {
    title: 'credits.topUp.planCallout.titleNoPlan',
    body: 'credits.topUp.planCallout.bodyNoPlan',
  },
  planRequiredFreeRuns: {
    title: 'credits.topUp.planCallout.titleFreeRuns',
    body: 'credits.topUp.planCallout.bodyFreeRuns',
  },
  planRequiredResubscribe: {
    title: 'credits.topUp.planCallout.titleEnded',
    body: 'credits.topUp.planCallout.bodyEnded',
  },
  planRequiredContactSales: {
    title: 'credits.topUp.planCallout.titleEnded',
    body: 'credits.topUp.planCallout.bodyContactSales',
  },
} as const satisfies Record<PlanCreditLine, { title: string; body: string }>

/** The plan-required callout for Billing and the credits flyout, or null when none applies. */
export function usePlanRequiredNote() {
  const { t } = useI18n()
  const line = usePlanCreditLine()
  const { canOpenPlans } = useBillingCapabilities()
  return computed<PlanRequiredNote | null>(() => {
    if (line.value === null) return null
    const keys = PLAN_CALLOUT_KEYS[line.value]
    const note = { title: t(keys.title), body: t(keys.body) }
    if (line.value === 'planRequiredContactSales') return note
    if (!canOpenPlans.value) return note
    return { ...note, action: t('credits.topUp.planCallout.choosePlan') }
  })
}

/** The same line as the Add credits dialog's plan-line fact. */
export function useAddCreditsPlanLine() {
  const line = usePlanCreditLine()
  return computed(() =>
    line.value === null ? undefined : ADD_CREDITS_LINES[line.value],
  )
}
