<template>
  <BillingAutoTopUpBanner v-if="autoTopUpKind" :kind="autoTopUpKind">
    <Button
      v-bind="button"
      variant="inverted"
      size="md"
      class="shrink-0"
      @click="open"
    >
      {{ $t('workspacePanel.billingStatus.updatePayment') }}
    </Button>
  </BillingAutoTopUpBanner>
  <div
    v-else-if="banner"
    class="@container"
    data-testid="billing-local-credit-banner"
  >
    <div
      role="status"
      class="flex flex-col gap-3 rounded-xl border border-border bg-background p-3 @2xl:flex-row @2xl:items-center @2xl:gap-2"
    >
      <div class="flex min-w-0 flex-1 flex-col gap-2">
        <div class="flex items-center gap-2">
          <i class="icon-[lucide--triangle-alert] text-warning" />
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
          size="md"
          @click="dismiss"
        >
          {{ $t('workspacePanel.billingStatus.outOfCredits.dismiss') }}
        </Button>
        <Button
          v-if="banner.action === 'addCredits'"
          :variant="addCreditsVariant"
          size="md"
          @click="handleAddCredits"
        >
          {{ $t('workspacePanel.billingStatus.outOfCredits.addCredits') }}
        </Button>
        <Button
          v-else-if="banner.action === 'updatePayment'"
          variant="inverted"
          size="md"
          :loading="isUpdatingPayment"
          @click="updatePayment('credit_banner')"
        >
          {{ $t('workspacePanel.billingStatus.updatePayment') }}
        </Button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  centsToCredits,
  formatCreditsFromCents,
} from '@/base/credits/comfyCredits'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useLongDate } from '@/platform/billing/composables/useLongDate'

import Button from '@comfyorg/design-system/button/Button'
import BillingAutoTopUpBanner from '@/platform/billing/legacy160/platform/billing/components/billingTab/BillingAutoTopUpBanner.vue'
import { useAutoTopUpBannerKind } from '@/platform/billing/legacy160/platform/billing/composables/useAutoTopUpBannerKind'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingDialogs } from '@/platform/billing/composables/useBillingDialogs'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { isCloud } from '@/platform/distribution/types'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { isMemberTopUpDenial } from '@/platform/billing/legacy160/platform/billing/addCreditsAvailability'
import { deriveLocalCreditBanner } from '@/platform/billing/legacy160/platform/billing/composables/deriveLocalCreditBanner'
import {
  isTopUpDeniedPastDue,
  usePaymentRecoveryDialog,
} from '@/platform/billing/composables/usePaymentRecoveryDialog'
import { usePlatformBillingLink } from '@/platform/billing/composables/usePlatformHandoff'
import { useBillingUI } from '@/platform/billing/composables/useBillingUI'

type BannerAction = 'addCredits' | 'updatePayment'

interface BannerView {
  title: string
  body: string
  action: BannerAction | null
  dismissible: boolean
}

const bs = 'workspacePanel.billingStatus'

const { suppressed = false, addCreditsVariant = 'secondary' } = defineProps<{
  suppressed?: boolean
  addCreditsVariant?: 'secondary' | 'inverted'
}>()

const billing = useBillingContext()
const { flags } = useFeatureFlags()
const { workspaceType } = useBillingUI()
const {
  canTopUp,
  topUpDenial,
  hasResolvedCapabilities,
  canManageBilling,
  runDeniedPaymentPastDue,
} = useBillingCapabilities()
const { showTopUpCreditsDialog } = useBillingDialogs()
const { updatePayment, reportShownWhile, isUpdatingPayment } =
  usePaymentRecoveryDialog()
const { t, locale } = useI18n()
const { longDate } = useLongDate()

const outOfCreditsDismissed = ref(false)
const lowCreditsDismissed = ref(false)

const subscription = computed(() => billing.subscription?.value ?? null)
const balance = computed(() => billing.balance?.value ?? null)
const isTeamPlan = computed(() => billing.isTeamPlan?.value ?? false)

const autoTopUp = useAutoTopUpBannerKind()
const { button, open } = usePlatformBillingLink('/profile/billing', {
  target: 'auto_top_up',
  action: 'update_payment',
})

const kind = computed(() => {
  if (suppressed) return null
  if (isCloud && autoTopUp.value) return autoTopUp.value
  return deriveLocalCreditBanner({
    autoTopUp: autoTopUp.value,
    unifiedBillingSettingsEnabled: flags.unifiedBillingSettingsEnabled,
    isCloud,
    isActive: subscription.value?.isActive === true,
    hasFunds: subscription.value?.hasFunds ?? null,
    lowBalance: balance.value?.lowBalance,
    outOfCreditsDismissed: outOfCreditsDismissed.value,
    lowCreditsDismissed: lowCreditsDismissed.value,
  })
})

const autoTopUpKind = computed(() =>
  kind.value === 'autoTopUpFailed' || kind.value === 'autoTopUpOff'
    ? kind.value
    : null,
)

watch(
  () => subscription.value?.hasFunds === false,
  (exhausted) => {
    if (!exhausted) outOfCreditsDismissed.value = false
  },
)

watch(
  () => balance.value?.lowBalance === true,
  (low) => {
    if (!low) lowCreditsDismissed.value = false
  },
)

const availableCents = computed(() => {
  const current = balance.value
  if (!current) return null
  return current.effectiveBalanceMicros ?? current.amountMicros
})

watch(availableCents, (cents, previous) => {
  if (previous != null && cents !== previous) lowCreditsDismissed.value = false
})

const audience = computed(() => (isTeamPlan.value ? 'team' : 'personal'))

const refillDate = computed(() =>
  longDate(billing.nextCreditRefillAt?.value ?? null),
)

function datedBody(key: string, noDateKey: string): string {
  return refillDate.value ? t(key, { date: refillDate.value }) : t(noDateKey)
}

function pastDueBodyKey(): string {
  if (audience.value === 'personal') {
    return `${bs}.outOfCredits.pastDuePersonalBody`
  }
  return canManageBilling.value
    ? `${bs}.outOfCredits.pastDueBody`
    : `${bs}.outOfCredits.pastDueMemberBody`
}

const pastDue = computed(
  () =>
    runDeniedPaymentPastDue.value || isTopUpDeniedPastDue(topUpDenial.value),
)

function outOfCreditsView(): BannerView | null {
  if (pastDue.value) {
    return {
      title: t(`${bs}.outOfCredits.title`),
      body: t(pastDueBodyKey()),
      action: canManageBilling.value ? 'updatePayment' : null,
      dismissible: true,
    }
  }
  if (canTopUp.value) {
    const bodyKey =
      audience.value === 'personal'
        ? `${bs}.outOfCredits.personalBody`
        : `${bs}.outOfCredits.body`
    const noDateKey =
      audience.value === 'personal'
        ? `${bs}.outOfCredits.personalBodyNoDate`
        : `${bs}.outOfCredits.bodyNoDate`
    return {
      title: t(`${bs}.outOfCredits.title`),
      body: datedBody(bodyKey, noDateKey),
      action: 'addCredits',
      dismissible: true,
    }
  }
  if (!hasResolvedCapabilities.value) return null
  return {
    title: t(`${bs}.outOfCredits.title`),
    body: refusedOutOfCreditsBody(),
    action: null,
    dismissible: true,
  }
}

function refusedOutOfCreditsBody(): string {
  const denial = topUpDenial.value
  if (isMemberTopUpDenial(denial)) {
    return datedBody(
      `${bs}.outOfCredits.memberBody`,
      `${bs}.outOfCredits.memberBodyNoDate`,
    )
  }
  if (denial === 'topup_purchases_paused') {
    return audience.value === 'personal'
      ? datedBody(
          `${bs}.outOfCredits.pausedPersonalBody`,
          `${bs}.outOfCredits.pausedPersonalBodyNoDate`,
        )
      : datedBody(
          `${bs}.outOfCredits.pausedBody`,
          `${bs}.outOfCredits.pausedBodyNoDate`,
        )
  }
  return t(
    audience.value === 'personal'
      ? `${bs}.outOfCredits.refusedPersonalBody`
      : `${bs}.outOfCredits.refusedBody`,
  )
}

function creditsLeft(): string {
  const cents = availableCents.value
  if (cents == null) return ''
  return formatCreditsFromCents({
    cents,
    locale: locale.value,
    numberOptions: { minimumFractionDigits: 0, maximumFractionDigits: 0 },
  })
}

function lowCreditsBodyKey(): string {
  if (topUpDenial.value === 'topup_purchases_paused')
    return `${bs}.lowCredits.pausedBody`
  if (!isCloud) return `${bs}.lowCredits.localBody`
  if (workspaceType.value !== 'team') return `${bs}.lowCredits.personalBody`
  return canManageBilling.value
    ? `${bs}.lowCredits.ownerBody`
    : `${bs}.lowCredits.memberBody`
}

function lowCreditsView(): BannerView {
  return {
    title: t(`${bs}.lowCredits.title`),
    body: t(
      lowCreditsBodyKey(),
      { credits: creditsLeft() },
      centsToCredits(availableCents.value ?? 0),
    ),
    action: canTopUp.value ? 'addCredits' : null,
    dismissible: true,
  }
}

const banner = computed<BannerView | null>(() => {
  if (kind.value === 'outOfCredits') return outOfCreditsView()
  if (kind.value === 'lowCredits') return lowCreditsView()
  return null
})

reportShownWhile(
  'credit_banner',
  () => kind.value === 'outOfCredits' && pastDue.value,
)

function dismiss() {
  const visible = kind.value
  if (visible === 'outOfCredits') {
    outOfCreditsDismissed.value = true
    if (balance.value?.lowBalance === true) lowCreditsDismissed.value = true
  } else if (visible === 'lowCredits') {
    lowCreditsDismissed.value = true
  }
}

function handleAddCredits() {
  void showTopUpCreditsDialog()
}
</script>
