<template>
  <div v-if="banner" v-bind="$attrs" class="@container">
    <div
      role="status"
      data-testid="billing-status-banner"
      class="flex flex-col gap-3 rounded-xl border border-border bg-background p-4 @2xl:flex-row @2xl:items-center @2xl:gap-2"
    >
      <div class="flex min-w-0 flex-1 flex-col gap-1">
        <div class="flex items-center gap-2">
          <i
            :class="
              banner.muted
                ? 'icon-[lucide--circle-alert] text-muted-foreground'
                : 'icon-[lucide--triangle-alert] text-warning'
            "
          />
          <span class="text-sm text-foreground">{{ banner.title }}</span>
        </div>
        <p class="m-0 pl-6 text-sm text-muted-foreground">{{ banner.body }}</p>
      </div>
      <div
        v-if="banner.dismissible || banner.action"
        class="flex shrink-0 flex-wrap items-center gap-2 pl-6 @2xl:pl-0"
      >
        <Button
          v-if="banner.dismissible"
          variant="textonly"
          size="lg"
          @click="dismiss"
        >
          {{ $t('workspacePanel.billingStatus.outOfCredits.dismiss') }}
        </Button>
        <Button
          v-if="banner.action === 'addCredits'"
          variant="secondary"
          size="lg"
          :data-dd-action-name="BILLING_ACTION_NAME.addCreditsStatusBanner"
          @click="handleAddCredits"
        >
          {{ $t('workspacePanel.billingStatus.outOfCredits.addCredits') }}
        </Button>
        <Button
          v-else-if="banner.action === 'reactivate'"
          variant="secondary"
          size="lg"
          :loading="isResubscribing"
          @click="openResumeConfirm"
        >
          {{ $t('workspacePanel.billingStatus.ending.reactivate') }}
        </Button>
        <Button
          v-else-if="banner.action === 'choosePlan'"
          v-bind="plansButton"
          variant="inverted"
          size="lg"
          class="no-underline"
          @click="openPlans"
        >
          {{ $t('workspacePanel.billingTab.plan.actions.choosePlan') }}
          <i class="icon-[lucide--arrow-up-right]" aria-hidden="true" />
        </Button>
        <Button
          v-else-if="banner.action === 'contactSales'"
          :variant="contactSalesVariant"
          size="lg"
          @click="handleContactSales"
        >
          {{ $t('workspacePanel.billingStatus.ending.contactSales') }}
        </Button>
        <PaymentRecoveryActions
          v-else-if="banner.action === 'updatePayment'"
          surface="status_banner"
          :offers-invoice="banner.payInvoiceAmount !== undefined"
        />
      </div>
    </div>
  </div>
  <BillingPlanConfirmDialog v-model="resumeConfirm" :run="handleResubscribe" />
</template>

<script setup lang="ts">
import {
  PLAN_CONFIRM_CLOSED,
  reducePlanConfirm,
  isMemberTopUpDenial,
} from '@comfyorg/account-core/billing'
import type {
  PlanConfirmState,
  BillingStatusBannerAudience,
  BillingStatusBannerKind,
  CapabilityDenialReason,
} from '@comfyorg/account-core/billing'
import Button from '@comfyorg/design-system/button/Button'
import { computed, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BillingPlanConfirmDialog from '@/platform/billing/components/billingTab/BillingPlanConfirmDialog.vue'
import PaymentRecoveryActions from '@/platform/billing/components/PaymentRecoveryActions.vue'
import { useBillingBanner } from '@/platform/billing/composables/useBillingBanner'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingDialogs } from '@/platform/billing/composables/useBillingDialogs'
import { useBillingUI } from '@/platform/billing/composables/useBillingUI'
import { useLongDate } from '@/platform/billing/composables/useLongDate'
import { pausedBannerCopy } from '@/platform/billing/composables/usePausedBanner'
import {
  isTopUpDeniedPastDue,
  usePaymentRecoveryDialog,
} from '@/platform/billing/composables/usePaymentRecoveryDialog'
import { usePlanEnded } from '@/platform/billing/composables/usePlanEnded'
import { usePlatformPlansLink } from '@/platform/billing/composables/usePlatformHandoff'
import { useResubscribe } from '@/platform/billing/composables/useResubscribe'
import { useScheduledPlanChange } from '@/platform/billing/composables/useScheduledPlanChange'
import { useWorkspaceTierLabel } from '@/platform/billing/composables/useWorkspaceTierLabel'
import { ENTERPRISE_URL } from '@/platform/billing/subscription/constants/tierPricing'
import { BILLING_ACTION_NAME } from '@/platform/billing/utils/billingActionNames'

type BannerAction =
  | 'addCredits'
  | 'reactivate'
  | 'choosePlan'
  | 'contactSales'
  | 'updatePayment'

defineOptions({ inheritAttrs: false })

const { section } = defineProps<{
  section?: 'planCredits' | 'members' | 'allowlist' | 'billing'
}>()

const { t } = useI18n()
const { longDate } = useLongDate()
const { nextCreditRefillAt, subscription } = useBillingContext()
const { permissions, canReactivatePlan, workspaceType } = useBillingUI()
const {
  canTopUp,
  topUpDenial,
  hasResolvedCapabilities,
  canManageBilling,
  canOpenPlans,
  openPlansDenial,
  planKind,
  runDeniedPaymentPastDue,
} = useBillingCapabilities()
const {
  kind: overallKind,
  lifecycleKind,
  audience,
  dismiss,
} = useBillingBanner()
const kind = computed(() =>
  section === 'billing' ? lifecycleKind.value : overallKind.value,
)
const { formatTierName } = useWorkspaceTierLabel()
const { isResubscribing, handleResubscribe } = useResubscribe()
const resumeConfirm = shallowRef<PlanConfirmState>(PLAN_CONFIRM_CLOSED)
const {
  scheduledChange,
  planNameWithPeriod: scheduledPlanName,
  isDisplayable: canShowScheduledChange,
} = useScheduledPlanChange()
const { showTopUpCreditsDialog } = useBillingDialogs()
const { reportShownWhile, payInvoiceAmount } = usePaymentRecoveryDialog()
const { button: plansButton, open: openPlans } = usePlatformPlansLink()
const { isSalesManagedPlan, isEnterprisePlan: isEndedEnterprisePlan } =
  usePlanEnded()

const canManage = computed(() => permissions.value.canManageSubscription)
const contactSalesVariant = computed(() =>
  kind.value === 'planEnded' ? 'inverted' : 'secondary',
)
// Strictly ENTERPRISE: an unrecognized tier must not borrow Enterprise copy
// (isUnknownTier's contract) nor lose its Reactivate path.
const isEnterprisePlan = computed(
  () => subscription.value?.tier === 'ENTERPRISE',
)
const refillDate = computed(() => longDate(nextCreditRefillAt.value))
const planEndDate = computed(() => longDate(subscription.value?.endDate))
const planEndedDate = computed(() => {
  const current = subscription.value
  return longDate(
    current?.endedAt === undefined ? current?.endDate : current.endedAt,
  )
})
const planName = computed(() => formatTierName(subscription.value?.tier, false))

interface BannerView {
  muted: boolean
  title: string
  body: string
  action: BannerAction | null
  dismissible: boolean
  paymentRecovery?: true
  payInvoiceAmount?: string
}

const bs = 'workspacePanel.billingStatus'

const audienceCopy = {
  team: {
    outOfCreditsBody: `${bs}.outOfCredits.body`,
    outOfCreditsBodyNoDate: `${bs}.outOfCredits.bodyNoDate`,
    outOfCreditsRefusedBody: `${bs}.outOfCredits.refusedBody`,
    outOfCreditsPausedBody: `${bs}.outOfCredits.pausedBody`,
    outOfCreditsPausedBodyNoDate: `${bs}.outOfCredits.pausedBodyNoDate`,
    endingTitle: `${bs}.ending.title`,
    endingBody: `${bs}.ending.body`,
  },
  personal: {
    outOfCreditsBody: `${bs}.outOfCredits.personalBody`,
    outOfCreditsBodyNoDate: `${bs}.outOfCredits.personalBodyNoDate`,
    outOfCreditsRefusedBody: `${bs}.outOfCredits.refusedPersonalBody`,
    outOfCreditsPausedBody: `${bs}.outOfCredits.pausedPersonalBody`,
    outOfCreditsPausedBodyNoDate: `${bs}.outOfCredits.pausedPersonalBodyNoDate`,
    endingTitle: `${bs}.ending.personalTitle`,
    endingBody: `${bs}.ending.personalBody`,
  },
} satisfies Record<BillingStatusBannerAudience, Record<string, string>>

const copy = computed(() => audienceCopy[audience.value ?? 'team'])

const PLAN_LIFECYCLE_KINDS: ReadonlySet<BillingStatusBannerKind> = new Set([
  'planEnded',
  'ending',
  'planChange',
])

const isLifecycleKind = computed(
  () => kind.value !== null && PLAN_LIFECYCLE_KINDS.has(kind.value),
)

const isHiddenOnSection = computed(() => {
  if (section === 'billing') return !isLifecycleKind.value
  return (
    section === 'members' &&
    workspaceType.value === 'personal' &&
    isLifecycleKind.value
  )
})

const PLANS_CREATOR_ONLY = 'not_original_owner' satisfies CapabilityDenialReason

function planEndedCopy(): {
  title: string
  ownerBody: string
  memberBody: string
} {
  const date = planEndedDate.value
  if (audience.value === 'personal') {
    const plan = planName.value
    const body = t(`${bs}.planEnded.personalBody`)
    return {
      title: date
        ? t(`${bs}.planEnded.personalTitle`, { plan, date })
        : t(`${bs}.planEnded.personalTitleNoDate`, { plan }),
      ownerBody: body,
      memberBody: body,
    }
  }
  if (!isSalesManagedPlan.value) {
    return {
      title: date
        ? t(`${bs}.planEnded.teamTitle`, { date })
        : t('workspacePanel.members.endedTeamTitle'),
      ownerBody:
        openPlansDenial.value === PLANS_CREATOR_ONLY
          ? t(`${bs}.planEnded.teamNotCreatorBody`)
          : t(`${bs}.planEnded.teamBody`),
      memberBody: t(`${bs}.planEnded.teamMemberBody`),
    }
  }
  const named = isEndedEnterprisePlan.value
  return {
    title: date
      ? t(`${bs}.planEnded.${named ? 'enterpriseTitle' : 'planTitle'}`, {
          date,
        })
      : t(
          `workspacePanel.members.${named ? 'endedEnterpriseTitle' : 'endedPlanTitle'}`,
        ),
    ownerBody: t(`${bs}.planEnded.${named ? 'enterpriseBody' : 'salesBody'}`),
    memberBody: t(`${bs}.planEnded.salesMemberBody`),
  }
}

function planEndedAction(): BannerAction | null {
  if (planKind.value === 'sales_managed')
    return canManage.value ? 'contactSales' : null
  return canOpenPlans.value ? 'choosePlan' : null
}

const planEndedView = (): BannerView => {
  const copy = planEndedCopy()
  return {
    muted: true,
    title: copy.title,
    body: canManage.value ? copy.ownerBody : copy.memberBody,
    action: planEndedAction(),
    dismissible: true,
  }
}

const outOfCreditsBody = (key: string, noDateKey: string): string =>
  refillDate.value ? t(key, { date: refillDate.value }) : t(noDateKey)

const pausedView = (): BannerView => {
  const paused = pausedBannerCopy(canManageBilling.value)
  const amount = paused.action ? payInvoiceAmount.value : null
  return {
    muted: paused.muted,
    title: t(paused.titleKey),
    body: amount
      ? t('workspacePanel.billingStatus.paused.invoiceBody', { amount })
      : t(paused.bodyKey),
    action: paused.action,
    dismissible: false,
    paymentRecovery: true,
    ...(amount && { payInvoiceAmount: amount }),
  }
}

function pastDueBodyKey(): string {
  if (audience.value === 'personal')
    return `${bs}.outOfCredits.pastDuePersonalBody`
  return canManageBilling.value
    ? `${bs}.outOfCredits.pastDueBody`
    : `${bs}.outOfCredits.pastDueMemberBody`
}

const pastDueView = (): BannerView => ({
  muted: false,
  title: t(`${bs}.outOfCredits.title`),
  body: t(pastDueBodyKey()),
  action: canManageBilling.value ? 'updatePayment' : null,
  dismissible: true,
  paymentRecovery: true,
})

function refusedOutOfCreditsBody(): string {
  const denial = topUpDenial.value
  if (isMemberTopUpDenial(denial)) {
    return outOfCreditsBody(
      `${bs}.outOfCredits.memberBody`,
      `${bs}.outOfCredits.memberBodyNoDate`,
    )
  }
  if (denial === 'topup_purchases_paused') {
    return outOfCreditsBody(
      copy.value.outOfCreditsPausedBody,
      copy.value.outOfCreditsPausedBodyNoDate,
    )
  }
  return t(copy.value.outOfCreditsRefusedBody)
}

const outOfCreditsView = (): BannerView | null => {
  if (runDeniedPaymentPastDue.value) return pastDueView()
  if (isTopUpDeniedPastDue(topUpDenial.value)) return pastDueView()
  if (canTopUp.value) {
    return {
      muted: false,
      title: t(`${bs}.outOfCredits.title`),
      body: outOfCreditsBody(
        copy.value.outOfCreditsBody,
        copy.value.outOfCreditsBodyNoDate,
      ),
      action: 'addCredits',
      dismissible: true,
    }
  }
  if (!hasResolvedCapabilities.value) return null
  return {
    muted: false,
    title: t(`${bs}.outOfCredits.title`),
    body: refusedOutOfCreditsBody(),
    action: null,
    dismissible: true,
  }
}

// An Enterprise contract renews through sales, not self-serve reactivation,
// so it gets its own copy and never a Reactivate action — even where the
// legacy rail would resolve canReactivatePlan true.
const enterpriseEndingView = (): BannerView => ({
  muted: true,
  title: t(`${bs}.ending.enterpriseTitle`, { date: planEndDate.value }),
  body: canManage.value
    ? t(`${bs}.ending.enterpriseBody`)
    : t(`${bs}.ending.memberBody`),
  action: canManage.value ? 'contactSales' : null,
  dismissible: false,
})

const selfServeEndingView = (): BannerView => ({
  muted: true,
  title: t(copy.value.endingTitle, {
    plan: planName.value,
    date: planEndDate.value,
  }),
  body: canManage.value
    ? t(copy.value.endingBody)
    : t(`${bs}.ending.memberBody`),
  action: canManage.value && canReactivatePlan.value ? 'reactivate' : null,
  dismissible: false,
})

const endingView = (): BannerView =>
  isEnterprisePlan.value ? enterpriseEndingView() : selfServeEndingView()

const planChangeView = (): BannerView | null =>
  canShowScheduledChange.value
    ? {
        muted: true,
        title: t(`${bs}.planChange.title`, {
          plan: scheduledPlanName.value,
          date: longDate(scheduledChange.value?.effective_at),
        }),
        body: t(`${bs}.planChange.body`),
        action: null,
        dismissible: true,
      }
    : null

const bannerViews: Record<BillingStatusBannerKind, () => BannerView | null> = {
  paused: pausedView,
  planEnded: planEndedView,
  outOfCredits: outOfCreditsView,
  ending: endingView,
  planChange: planChangeView,
}

function forBillingTab(view: BannerView): BannerView {
  return { ...view, dismissible: false }
}

const banner = computed<BannerView | null>(() => {
  if (!kind.value || isHiddenOnSection.value) return null
  const view = bannerViews[kind.value]()
  return view && section === 'billing' ? forBillingTab(view) : view
})
reportShownWhile('status_banner', () => banner.value?.paymentRecovery === true)

function handleAddCredits() {
  void showTopUpCreditsDialog()
}
function openResumeConfirm() {
  const endDate = subscription.value?.endDate
  if (!endDate) return
  resumeConfirm.value = reducePlanConfirm(resumeConfirm.value, {
    type: 'opened',
    intent: { kind: 'resume', planName: planName.value, renewsAt: endDate },
  })
}
function handleContactSales() {
  window.open(ENTERPRISE_URL, '_blank', 'noopener,noreferrer')
}
</script>
