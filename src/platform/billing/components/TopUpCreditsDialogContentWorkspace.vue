<template>
  <Card class="flex min-h-[500px] w-[min(512px,95vw)] flex-col shadow-md">
    <!-- Header -->
    <div class="flex items-center justify-between p-8">
      <div class="flex items-center gap-2">
        <button
          v-if="step === 'confirm'"
          class="cursor-pointer rounded-sm border-none bg-transparent p-0 text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
          :disabled="paymentLocked"
          :aria-label="$t('g.back')"
          @click="showAmountStep"
        >
          <i class="icon-[lucide--arrow-left] size-5" />
        </button>
        <DialogTitle
          v-if="step === 'amount' || step === 'confirm'"
          class="m-0 font-bold"
        >
          {{
            step === 'confirm'
              ? $t('credits.topUp.confirmTitle')
              : isInsufficientCredits
                ? $t('credits.topUp.addMoreCreditsToRun')
                : $t('credits.topUp.addMoreCredits')
          }}
        </DialogTitle>
      </div>
      <button
        class="cursor-pointer rounded-sm border-none bg-transparent p-0 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
        :aria-label="$t('g.close')"
        @click="
          () =>
            handleClose(
              !topupIsParkedWithoutLink &&
                step !== 'checkoutOpened' &&
                step !== 'checkoutBlocked',
            )
        "
      >
        <i class="icon-[lucide--x] size-6" />
      </button>
    </div>
    <p
      v-if="isInsufficientCredits && step === 'amount'"
      class="m-0 px-8 pb-4 text-sm text-muted-foreground"
    >
      {{ $t('credits.topUp.insufficientWorkflowMessage') }}
    </p>

    <template v-if="step === 'confirm'">
      <p class="m-0 px-8 text-sm text-muted-foreground">
        {{ $t('credits.topUp.confirmSubtitle') }}
      </p>
      <div class="flex flex-col gap-3 px-8 pt-6 font-semibold">
        <span class="flex items-center gap-2 py-2 text-2xl tabular-nums">
          <i class="icon-[lucide--coins] size-5 text-credit" />
          {{ formatNumber(creditsModel) }}
        </span>
        <div class="flex items-center justify-between border-t pt-4 text-base">
          <span>
            {{ $t('subscription.preview.totalDueToday') }}
          </span>
          <span class="tabular-nums">
            {{ displayTotal }}
          </span>
        </div>
      </div>
      <p
        v-if="checkoutRecovery === 'refused' && !taxClassificationRequired"
        class="m-0 px-8 pt-4 text-sm text-muted-foreground"
      >
        {{ $t('credits.topUp.noPaymentMethodCheckoutHint') }}
      </p>
      <p
        v-else-if="checkoutRecovery === 'failed' && !taxClassificationRequired"
        role="alert"
        class="m-0 px-8 pt-4 text-sm text-destructive"
      >
        {{ checkoutRefusal ?? $t('credits.topUp.checkoutOpenFailed') }}
      </p>
    </template>

    <div
      v-if="step === 'checkoutOpened'"
      class="flex flex-col items-center gap-3 px-8 text-center"
    >
      <DialogTitle class="m-0 text-center text-xl lg:text-2xl">
        {{ $t('credits.topUp.checkoutOpenedTitle') }}
      </DialogTitle>
      <p class="m-0 text-sm text-balance text-muted-foreground">
        {{ $t('credits.topUp.checkoutOpenedBody') }}
      </p>
      <p
        v-if="checkoutReopenFailed && !taxClassificationRequired"
        role="alert"
        class="m-0 text-sm text-destructive"
      >
        {{ checkoutRefusal ?? $t('credits.topUp.checkoutOpenFailed') }}
      </p>
    </div>

    <div
      v-if="step === 'checkoutBlocked'"
      class="flex flex-col items-center gap-3 px-8 text-center"
    >
      <DialogTitle class="m-0 text-center text-xl lg:text-2xl">
        {{ $t('credits.topUp.checkoutBlockedTitle') }}
      </DialogTitle>
      <p
        v-if="!taxClassificationRequired"
        class="m-0 text-sm text-balance text-muted-foreground"
      >
        {{ $t('credits.topUp.checkoutBlockedBody') }}
      </p>
    </div>

    <div
      v-if="step === 'defaultCardBlocked'"
      class="flex flex-col items-center gap-3 px-8 text-center"
    >
      <DialogTitle class="m-0 text-center text-xl lg:text-2xl">
        {{ $t('credits.topUp.defaultCardBlockedTitle') }}
      </DialogTitle>
      <p class="m-0 text-sm text-balance text-muted-foreground">
        {{ $t('credits.topUp.defaultCardBlockedBody') }}
      </p>
    </div>

    <template v-if="step === 'verifying'">
      <div class="flex flex-col items-center gap-3 px-8 text-center">
        <i class="icon-[lucide--shield-alert] size-10 text-warning" />
        <DialogTitle class="m-0 text-xl lg:text-2xl">
          {{ $t('credits.topUp.verifyTitle') }}
        </DialogTitle>
        <p class="m-0 text-sm text-balance text-muted-foreground">
          {{ verifyingBody }}
        </p>
        <span v-if="topupReconciliationOperationId" class="font-mono text-sm">
          {{ topupReconciliationOperationId }}
        </span>
      </div>
    </template>

    <TopUpAmountFields
      v-if="step === 'amount'"
      :pay-amount
      :credits="creditsModel"
      :selected-preset
      :max-amount="maxTopup.usd"
      :max-credits="maxTopup.credits"
      :plan-credit-copy
      @preset="handlePresetClick"
      @pay-amount="handlePayAmountChange"
      @credits="creditsModel = $event"
    />

    <div
      v-if="negativeBalanceCredits !== null && step === 'amount'"
      :class="
        cn(
          'flex flex-col px-8 pt-4 text-sm text-muted-foreground',
          balanceAfter?.runsPaused && 'text-warning',
        )
      "
      data-testid="topup-negative-balance"
    >
      <p class="m-0">
        {{
          $t(
            'credits.topUp.negativeBalanceNotice',
            { credits: formatNumber(negativeBalanceCredits) },
            negativeBalanceCredits,
          )
        }}
      </p>
      <p v-if="balanceAfter" class="m-0">
        {{
          balanceAfter.credits < 0
            ? $t(
                'credits.topUp.stillNegativeAfterTopup',
                { credits: formatNumber(-balanceAfter.credits) },
                -balanceAfter.credits,
              )
            : $t(
                'credits.topUp.balanceAfterTopup',
                { credits: formatNumber(balanceAfter.credits) },
                balanceAfter.credits,
              )
        }}
      </p>
    </div>
    <p
      v-if="taxClassificationRequired"
      class="m-0 px-8 pt-4 text-center text-sm text-warning"
      role="alert"
    >
      {{ $t('credits.topUp.taxClassificationRequired') }}
      <a
        :href="buildSupportUrl('billing')"
        target="_blank"
        rel="noopener noreferrer"
        class="text-inherit underline hover:no-underline"
      >
        {{ $t('credits.topUp.taxClassificationSupport') }}
      </a>
    </p>
    <p
      v-if="isBelowMin && step === 'amount'"
      class="m-0 flex items-center justify-center gap-1 px-8 pt-4 text-center text-sm text-destructive"
    >
      <i class="icon-[lucide--coins]" />
      {{
        $t('credits.topUp.minRequired', {
          credits: formatNumber(minTopup.credits),
        })
      }}
    </p>
    <p
      v-if="showCeilingWarning && step === 'amount'"
      class="m-0 flex items-center justify-center gap-1 px-8 pt-4 text-center text-sm text-warning"
    >
      <i class="icon-[lucide--coins]" />
      {{
        $t('credits.topUp.maxAllowed', {
          credits: formatNumber(maxTopup.credits),
        })
      }}
      <span>{{ $t('credits.topUp.needMore') }}</span>
      <a :href="ENTERPRISE_URL" target="_blank" class="ml-1 text-inherit">{{
        $t('credits.topUp.contactUs')
      }}</a>
    </p>

    <div class="mt-auto flex flex-col gap-8 p-8">
      <div v-if="step === 'verifying'">
        <Button
          v-if="topupIsFailedRetryable"
          variant="primary"
          size="lg"
          class="w-full"
          @click="startOverTopup"
        >
          {{ $t('credits.topUp.startOver') }}
        </Button>
        <Button
          v-else-if="topupIsParkedWithoutLink"
          variant="secondary"
          size="lg"
          class="w-full"
          @click="() => handleClose(false)"
        >
          {{ $t('g.ok') }}
        </Button>
        <Button
          v-else-if="!topupReconciliationOperationId"
          variant="primary"
          size="lg"
          class="w-full"
          :disabled="!topupActionUrl || !canTopUp"
          :loading="!topupActionUrl"
          :aria-label="$t('subscription.preview.completeVerification')"
          @click="openTopupVerification"
        >
          {{ $t('subscription.preview.completeVerification') }}
        </Button>
      </div>
      <div
        v-else-if="step === 'checkoutOpened'"
        class="flex flex-col items-center gap-4"
      >
        <Button
          variant="secondary"
          size="lg"
          class="w-full"
          @click="() => handleClose(false)"
        >
          {{ $t('g.close') }}
        </Button>
        <Button
          variant="link"
          size="md"
          :disabled="!canTopUp || taxClassificationRequired"
          :loading
          @click="reopenCheckout"
        >
          {{ $t('credits.topUp.reopenCheckout') }}
          <i class="icon-[lucide--external-link]" />
        </Button>
      </div>
      <Button
        v-else-if="step === 'checkoutBlocked'"
        :disabled="taxClassificationRequired"
        variant="primary"
        size="lg"
        class="w-full"
        :loading="loading"
        @click="retryBlockedCheckout"
      >
        {{ $t('credits.topUp.openCheckout') }}
        <i class="icon-[lucide--external-link]" />
      </Button>
      <Button
        v-else-if="step === 'defaultCardBlocked' && blockedDefaultCardUrl"
        as="a"
        :href="blockedDefaultCardUrl"
        target="_blank"
        rel="noopener"
        variant="primary"
        size="lg"
        class="w-full no-underline"
        @click="followBlockedDefaultCardLink"
      >
        {{ $t('credits.topUp.openPaymentPage') }}
        <i class="icon-[lucide--external-link]" />
      </Button>
      <div v-else class="flex flex-col gap-2">
        <div
          v-if="processingPayment && step === 'amount'"
          role="status"
          class="flex flex-col gap-1 rounded-2xl border border-border/60 p-4"
          data-testid="topup-payment-processing-notice"
        >
          <div class="flex items-center gap-2">
            <i
              class="icon-[lucide--circle-alert] text-muted-foreground"
              aria-hidden="true"
            />
            <span class="text-sm text-foreground">{{
              processingNoticeTitle
            }}</span>
          </div>
          <p class="m-0 pl-6 text-sm text-muted-foreground">
            {{ $t('credits.topUp.paymentProcessingBody') }}
          </p>
        </div>
        <TopUpAutoTopUpCard
          v-if="step === 'amount' && !processingPayment"
          class="mb-2"
        />
        <Button
          v-if="step === 'confirm' && topupActionUrl && canTopUp"
          variant="primary"
          size="lg"
          @click="openTopupVerification"
        >
          {{ $t('subscription.preview.completeVerification') }}
        </Button>
        <Button
          v-if="step === 'confirm' && checkoutRecovery"
          variant="primary"
          size="lg"
          :disabled="
            !isValidAmount ||
            paymentLocked ||
            !canTopUp ||
            taxClassificationRequired
          "
          :loading="paymentInFlight"
          @click="continueToCheckout"
        >
          {{ $t('credits.topUp.continueToCheckout') }}
          <i class="icon-[lucide--external-link]" />
        </Button>
        <Button
          v-else
          :disabled="
            !isValidAmount ||
            paymentLocked ||
            !canTopUp ||
            taxClassificationRequired
          "
          :loading="paymentInFlight"
          :variant="
            step === 'confirm' && topupActionUrl ? 'tertiary' : 'primary'
          "
          size="lg"
          class="tabular-nums"
          :data-dd-action-name="BILLING_ACTION_NAME.topUpPrimary"
          @click="handlePrimaryAction"
        >
          {{
            step === 'confirm'
              ? $t('credits.topUp.payAmount', { amount: displayTotal })
              : $t('subscription.addCredits')
          }}
        </Button>
        <Button
          v-if="
            step === 'confirm' && checkoutRecovery && !taxClassificationRequired
          "
          variant="secondary"
          size="lg"
          :disabled="paymentLocked"
          :loading="openingDefaultCardPortal"
          @click="setDefaultCard"
        >
          {{ $t('credits.topUp.setDefaultCard') }}
        </Button>
      </div>
      <div
        v-if="step === 'amount'"
        class="flex items-center justify-center gap-1"
      >
        <a
          :href="pricingUrl"
          target="_blank"
          class="flex items-center gap-1 text-sm text-muted-foreground no-underline transition-colors hover:text-foreground"
        >
          {{ $t('credits.topUp.viewPricing') }}
          <i class="icon-[lucide--external-link]" />
        </a>
      </div>
    </div>
  </Card>
</template>

<script setup lang="ts">
import type {
  BillingOperationTerminal,
  TopupBalanceAfter,
} from '@comfyorg/account-core/billing'
import {
  addCreditsRefusalFor,
  getTopupAmountPreset,
  PURCHASE_REFUSAL_SERVER_CODES,
  TOPUP_TAX_CLASSIFICATION_REQUIRED,
} from '@comfyorg/account-core/billing'
import type { CreateTopupResponse } from '@comfyorg/billing-core'
import Button from '@comfyorg/design-system/button/Button'
import Card from '@comfyorg/design-system/card/Card'
import DialogTitle from '@comfyorg/design-system/dialog/DialogTitle'
import { getErrorMessage } from '@comfyorg/shared-frontend-utils/errorUtil'
import { cn } from '@comfyorg/tailwind-utils'
import { useTelemetry } from '@comfyorg/telemetry'
import type { PaymentIntentSource } from '@comfyorg/telemetry/types'
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  centsToCredits,
  creditsToUsd,
  formatUsdFromCents,
  usdToCredits,
} from '@/base/credits/comfyCredits'
import { useToast } from '@/components/ui/toast/toastStore'
import { useExternalLink } from '@/composables/useExternalLink'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { topupCheckoutFailure } from '@/platform/billing/addCredits/addCreditsFacts'
import { billingApi } from '@/platform/billing/api/billingApi'
import type { BillingTab } from '@/platform/billing/billingTab'
import { reserveBillingTab } from '@/platform/billing/billingTab'
import TopUpAmountFields from '@/platform/billing/components/TopUpAmountFields.vue'
import TopUpAutoTopUpCard from '@/platform/billing/components/TopUpAutoTopUpCard.vue'
import { watchForTopupBalanceUpdate } from '@/platform/billing/composables/topupBalanceRefresh'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { usePendingTopup } from '@/platform/billing/composables/usePendingTopup'
import { useProcessingTopupPayment } from '@/platform/billing/composables/useProcessingTopupPayment'
import { useTopupOperation } from '@/platform/billing/composables/useTopupOperation'
import { isBlockedOnCustomerPhase } from '@/platform/billing/customerAttention'
import { useTopUpPlanCreditCopy } from '@/platform/billing/legacy160/platform/billing/composables/useTopUpPlanCreditCopy'
import { registerRefreshOnReturn } from '@/platform/billing/refreshOnReturn'
import { UncreditedTopupResponse } from '@/platform/billing/sdk/topupOperationView'
import { ENTERPRISE_URL } from '@/platform/billing/subscription/constants/tierPricing'
import { topupCheckoutReturnUrl } from '@/platform/billing/topupCheckoutReturnUrl'
import { BILLING_ACTION_NAME } from '@/platform/billing/utils/billingActionNames'
import { categorizeBillingApiError } from '@/platform/billing/utils/billingFailureCategory'
import {
  bindOperationToCheckoutJourney,
  clearCheckoutJourney,
  getActiveCheckoutJourney,
  resolveCheckoutAssignment,
  resolveCheckoutJourney,
  resolveEntrySource,
} from '@/platform/billing/utils/checkoutJourney'
import {
  trackCheckoutJourneyPhase,
  useCheckoutJourneyExit,
} from '@/platform/billing/utils/checkoutJourneyTelemetry'
import { isCloud } from '@/platform/distribution/types'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { useSettingsDialog } from '@/platform/settings/composables/useSettingsDialog'
import { buildSupportUrl } from '@/platform/support/config'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import { api } from '@/scripts/api'
import { useDialogStore } from '@/stores/dialogStore'

const { isInsufficientCredits = false, source } = defineProps<{
  isInsufficientCredits?: boolean
  source?: PaymentIntentSource
}>()

const { d, locale, n, t } = useI18n()
const { payment: processingPayment } = useProcessingTopupPayment()
const processingNoticeTitle = computed(() => {
  const cents = processingPayment.value?.paymentAmountCents
  if (typeof cents !== 'number')
    return t('credits.topUp.paymentProcessingTitleNoAmount')
  return t('credits.topUp.paymentProcessingTitle', {
    amount: formatUsdFromCents({
      cents,
      locale: locale.value,
      numberOptions: {
        style: 'currency',
        currency: 'USD',
        minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
        maximumFractionDigits: cents % 100 === 0 ? 0 : 2,
      },
    }),
  })
})
const dialogStore = useDialogStore()
const settingsDialog = useSettingsDialog()
const telemetry = useTelemetry()
const toast = useToast()
const { buildDocsUrl, docsPaths } = useExternalLink()
const { balance, fetchBalance, fetchStatus } = useBillingContext()
const planCreditCopy = useTopUpPlanCreditCopy()
const billingCapabilities = useBillingCapabilities()
const { canTopUp } = billingCapabilities

const workspaceStore = useWorkspaceIdentity()

function enterTopupJourney(): void {
  const workspaceId = workspaceStore.activeWorkspaceId
  const ownerUid = useAuthStore().userId
  if (!workspaceId || !ownerUid) return

  const entrySource = resolveEntrySource(source, 'settings_billing')
  const resolved = resolveCheckoutJourney({
    actorUid: ownerUid,
    workspaceId,
    entryFlow: 'topup',
    entrySource,
    paymentIntentSource: source,
    intent: entrySource,
    assignment: resolveCheckoutAssignment(api.getServerFeatures()),
  })
  if (resolved.status === 'blocked' || resolved.resumed) return

  trackCheckoutJourneyPhase(resolved.record, { phase: 'entered' })
}

onMounted(enterTopupJourney)
useCheckoutJourneyExit()
const {
  billingClient,
  isAddingCredits,
  topupOperation,
  topup,
  createHostedCheckout,
  dismissOperation,
  adoptPendingOperation,
  quoteTopup,
} = useTopupOperation()
let purchaseAttempt: AbortController | undefined
const topupActionUrl = computed(() => topupOperation.value?.actionUrl ?? null)
const topupAuthenticationError = computed(
  () => topupOperation.value?.errorMessage ?? null,
)
const topupIsFailedRetryable = computed(
  () => topupOperation.value?.authenticationState === 'failed_retryable',
)
// Parked on the customer with no link to send them to. The operation stays open
// server-side, and that also refuses a replacement purchase, so this state
// explains the wait rather than offering a restart that would be rejected.
// Leaving this screen keeps the pending-top-up marker: the copy sends the
// customer off to pay elsewhere, and the marker outlives the wait, so it is
// what refreshes the balance when they come back to a settled purchase.
// Latent on this rail today — only the legacy hosted-checkout path sets the
// marker, so usually there is none here to keep. Preserving it is still right,
// and it starts paying off if this rail ever sets one when it parks.
const topupIsParkedWithoutLink = computed(
  () =>
    !topupActionUrl.value &&
    isBlockedOnCustomerPhase(topupOperation.value?.phase),
)
const topupReconciliationOperationId = computed(() =>
  topupOperation.value?.status === 'reconciliation_needed'
    ? topupOperation.value.opId
    : null,
)
const verifyingBody = computed(() => {
  if (topupReconciliationOperationId.value) {
    return t('billingOperation.reconciliationDetail')
  }
  if (topupAuthenticationError.value) return topupAuthenticationError.value
  if (topupIsParkedWithoutLink.value) {
    return t('credits.topUp.awaitingBankApprovalBody')
  }
  const deadline = new Date(topupOperation.value?.authenticationDeadline ?? '')
  if (Number.isNaN(deadline.getTime())) return t('credits.topUp.verifyBody')
  return t('credits.topUp.verifyByBody', {
    date: d(deadline, { month: 'long', day: 'numeric' }),
    time: d(deadline, { hour: 'numeric', minute: '2-digit' }),
  })
})

// Constants
const MIN_AMOUNT = 5
const MAX_AMOUNT = 10000
const DEFAULT_AMOUNT = 50

function wholeDollarsOrNull(cents: number | null | undefined): number | null {
  if (cents == null) return null
  const dollars = cents / 100
  return Number.isInteger(dollars) ? dollars : null
}

function servedBoundOr(
  fallbackUsd: number,
  cents: number | undefined,
  credits: number | undefined,
) {
  return cents === undefined || credits === undefined
    ? { usd: fallbackUsd, credits: usdToCredits(fallbackUsd) }
    : { usd: cents / 100, credits }
}

const minTopup = computed(() =>
  servedBoundOr(
    MIN_AMOUNT,
    balance.value?.minTopupCents,
    balance.value?.minTopupCredits,
  ),
)
const maxTopup = computed(() =>
  servedBoundOr(
    MAX_AMOUNT,
    balance.value?.maxTopupCents,
    balance.value?.maxTopupCredits,
  ),
)

const openingAmount = computed(() =>
  Math.min(
    wholeDollarsOrNull(balance.value?.suggestedTopupAmountCents) ??
      DEFAULT_AMOUNT,
    maxTopup.value.usd,
  ),
)
function openingPreset(amount: number): number | null {
  return amount === DEFAULT_AMOUNT ? DEFAULT_AMOUNT : null
}
const selectedPreset = ref(openingPreset(openingAmount.value))
const payAmount = ref(openingAmount.value)
const amountEditedByUser = ref(false)

watch(openingAmount, (amount) => {
  if (amountEditedByUser.value || step.value !== 'amount') return
  payAmount.value = amount
  selectedPreset.value = openingPreset(amount)
})
const loading = ref(false)
const paymentSubmitted = ref(false)
const checkoutRecovery = ref<'refused' | 'failed' | null>(null)
const checkoutRefusal = ref<string | null>(null)
const billingWorkspace = computed(
  () =>
    `${workspaceStore.workspaceTransitionGeneration}:${workspaceStore.activeWorkspaceId}`,
)
const refusedTaxWorkspace = ref<string>()
const blockedDefaultCardUrl = ref<string | null>(null)
const checkoutReopenFailed = ref(false)
const stepBeforeCheckoutBlocked = ref<'confirm' | 'checkoutOpened'>('confirm')
const step = ref<
  | 'amount'
  | 'confirm'
  | 'verifying'
  | 'checkoutOpened'
  | 'checkoutBlocked'
  | 'defaultCardBlocked'
>(topupOperation.value && canTopUp.value ? 'verifying' : 'amount')

// Computed
const pricingUrl = computed(() =>
  buildDocsUrl(docsPaths.partnerNodesPricing, {
    campaign: 'top_up_dialog',
    includeLocale: true,
  }),
)

const creditsModel = computed({
  get: () => usdToCredits(payAmount.value),
  set: (newCredits: number) => {
    payAmount.value = Math.round(creditsToUsd(newCredits))
    selectedPreset.value = null
    amountEditedByUser.value = true
  },
})

const isValidAmount = computed(
  () =>
    payAmount.value >= minTopup.value.usd &&
    payAmount.value <= maxTopup.value.usd,
)

const negativeBalanceCredits = computed(() => {
  const info = balance.value
  const cents = info?.effectiveBalanceMicros
  if (cents === undefined || cents >= 0) return null
  if (info?.effectiveBalanceAuthoritative === false) return null
  return centsToCredits(-cents)
})

const balanceQuoteRequest = computed(() =>
  negativeBalanceCredits.value !== null && isValidAmount.value
    ? {
        amountCents: payAmount.value * 100,
        workspace: billingWorkspace.value,
        key: `${billingWorkspace.value}:${payAmount.value * 100}:${negativeBalanceCredits.value}`,
      }
    : null,
)
const balanceQuoteKey = computed(() => balanceQuoteRequest.value?.key ?? null)
const balanceAfter = shallowRef<TopupBalanceAfter>()
let checkoutScope: AbortController | null = null
watch(
  balanceQuoteKey,
  (_key, _previous, onCleanup) => {
    balanceAfter.value = undefined
    const request = balanceQuoteRequest.value
    if (request === null) return
    const scope = new AbortController()
    const timer = setTimeout(async () => {
      const quoted = await quoteTopup(request.amountCents, scope.signal)
      if (scope.signal.aborted || request.key !== balanceQuoteKey.value) return
      if (quoted && 'refusal' in quoted) {
        refusedTaxWorkspace.value = request.workspace
        purchaseAttempt?.abort()
        checkoutScope?.abort()
        return
      }
      balanceAfter.value = quoted?.balanceAfter
    }, 300)
    onCleanup(() => {
      clearTimeout(timer)
      scope.abort()
    })
  },
  { flush: 'sync', immediate: true },
)
const taxClassificationRequired = computed(
  () =>
    !topupOperation.value &&
    refusedTaxWorkspace.value === billingWorkspace.value,
)

const isBelowMin = computed(() => payAmount.value < minTopup.value.usd)
const showCeilingWarning = computed(() => payAmount.value >= maxTopup.value.usd)

const displayTotal = computed(() =>
  n(payAmount.value, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }),
)

const paymentInFlight = computed(
  () =>
    loading.value ||
    paymentSubmitted.value ||
    isAddingCredits.value ||
    !!topupOperation.value,
)

const openingDefaultCardPortal = ref(false)

const paymentLocked = computed(
  () => paymentInFlight.value || openingDefaultCardPortal.value,
)

watch(
  [isAddingCredits, topupOperation, canTopUp],
  ([addingCredits, operation, allowed]) => {
    if (addingCredits || operation) loading.value = false
    if (step.value === 'verifying' && !addingCredits && !operation) {
      step.value = 'amount'
      return
    }
    if (operation && allowed) {
      step.value = 'verifying'
    }
  },
)

// Utility functions
function formatNumber(num: number): string {
  return num.toLocaleString('en-US')
}

// Event handlers
function handlePayAmountChange(value: number) {
  payAmount.value = value
  selectedPreset.value = null
  amountEditedByUser.value = true
}

function handlePresetClick(amount: number) {
  payAmount.value = amount
  selectedPreset.value = amount
  amountEditedByUser.value = true
}

function handlePrimaryAction() {
  if (taxClassificationRequired.value) return
  if (step.value === 'amount') {
    telemetry?.trackBillingEvent({
      operation: 'topup',
      stage: 'intent',
      outcome: 'pending',
      payment_intent_source: source,
    })
    step.value = 'confirm'
    return
  }
  void handleBuy()
}

function openTopupVerification() {
  if (!topupActionUrl.value) return
  window.open(topupActionUrl.value, '_blank', 'noopener,noreferrer')
}

function showAmountStep() {
  stopPayOfferOnCardReturn()
  checkoutRecovery.value = null
  step.value = 'amount'
}

function startOverTopup() {
  purchaseAttempt?.abort()
  purchaseAttempt = undefined
  const operation = topupOperation.value
  if (operation) dismissOperation(operation.opId)
  paymentSubmitted.value = false
  showAmountStep()
}

function handleClose(clearTracking = true) {
  if (clearTracking) {
    usePendingTopup().clearPendingTopup()
  }
  dialogStore.closeDialog({ key: 'top-up-credits' })
}

async function handleBuy() {
  if (paymentLocked.value || !isValidAmount.value || !canTopUp.value) {
    return
  }

  const attempt = new AbortController()
  purchaseAttempt = attempt
  const isCurrentAttempt = () => attempt === purchaseAttempt
  checkoutRecovery.value = null
  loading.value = true
  paymentSubmitted.value = true
  const attemptStartedAt = Date.now()
  const amountCents = payAmount.value * 100
  try {
    telemetry?.trackApiCreditTopupButtonPurchaseClicked(payAmount.value)
    telemetry?.trackBillingEvent({
      operation: 'topup',
      stage: 'started',
      outcome: 'pending',
      payment_intent_source: source,
      amount_cents: amountCents,
      amount_preset: getTopupAmountPreset(selectedPreset.value),
    })
    telemetry?.trackBillingEvent({
      operation: 'operation',
      stage: 'started',
      outcome: 'pending',
      operation_type: 'topup',
      billing_client: billingClient,
    })

    const submittingJourney = getActiveCheckoutJourney()
    if (submittingJourney) {
      trackCheckoutJourneyPhase(submittingJourney, { phase: 'submitted' })
    }

    const response = await topup(amountCents, attempt.signal)
    if (!response) {
      if (isCurrentAttempt()) paymentSubmitted.value = false
      reportTerminal(attemptStartedAt, {
        stage: 'failed',
        outcome: 'failure',
        failure_category: attempt.signal.aborted
          ? 'stale_operation'
          : 'unknown',
      })
      return
    }

    const submittingJourneyStillActive =
      submittingJourney !== null &&
      getActiveCheckoutJourney()?.journey_id === submittingJourney.journey_id
    if (submittingJourneyStillActive) {
      const linkedJourney = bindOperationToCheckoutJourney(
        response.billing_op_id,
      )
      if (linkedJourney) {
        trackCheckoutJourneyPhase(linkedJourney, {
          phase: 'operation_linked',
          billing_op_id: response.billing_op_id,
        })
      }
    }

    reportResponseTerminal(response, attemptStartedAt)

    if (response.status === 'completed') {
      if (
        getActiveCheckoutJourney()?.billing_op_id === response.billing_op_id
      ) {
        clearCheckoutJourney()
      }
      toast.success(t('credits.topUp.purchaseSuccess'), { duration: 5000 })
      await Promise.allSettled([fetchBalance(), fetchStatus()])
      if (!isCurrentAttempt()) return
      handleClose(false)
      settingsDialog.show(isCloud ? 'workspace' : 'credits')
    } else if (response.status === 'pending') {
      void adoptPendingOperation(response.billing_op_id, {
        attemptStartedAt,
        paymentIntentSource: source,
      })
        .then(() => {
          if (isCurrentAttempt()) paymentSubmitted.value = false
        })
        .catch(() => {
          reportPurchaseError(
            attemptStartedAt,
            response.billing_op_id,
            undefined,
            isCurrentAttempt(),
          )
        })
    } else {
      if (isCurrentAttempt()) paymentSubmitted.value = false
      toast.error(t('credits.topUp.purchaseError'), {
        description: t('credits.topUp.unknownError'),
      })
    }
  } catch (error) {
    reportPurchaseError(attemptStartedAt, undefined, error, isCurrentAttempt())
  } finally {
    if (isCurrentAttempt()) loading.value = false
  }
}

function reportPurchaseError(
  attemptStartedAt: number,
  billingOpId?: string,
  error?: unknown,
  currentAttempt = true,
) {
  if (currentAttempt) paymentSubmitted.value = false
  console.error('Purchase failed', ...(error === undefined ? [] : [error]))

  reportTerminal(
    attemptStartedAt,
    {
      stage: 'failed',
      outcome: 'failure',
      failure_category:
        error === undefined ? 'unknown' : categorizeBillingApiError(error),
    },
    billingOpId,
  )
  if (isNoPaymentMethodRefusal(error)) {
    if (currentAttempt) checkoutRecovery.value = 'refused'
    return
  }
  toast.error(t('credits.topUp.purchaseError'), {
    description: purchaseErrorDetail(error),
  })
}

function isNoPaymentMethodRefusal(error: unknown): boolean {
  return (
    error instanceof WorkspaceApiError && error.code === 'NO_PAYMENT_METHOD'
  )
}

let unmounted = false
let stopDefaultCardReturnRefresh: (() => void) | null = null
watch(
  billingWorkspace,
  () => {
    purchaseAttempt?.abort()
    checkoutScope?.abort()
    stopPayOfferOnCardReturn()
  },
  { flush: 'sync' },
)
onUnmounted(() => {
  unmounted = true
  purchaseAttempt?.abort()
  checkoutScope?.abort()
  stopPayOfferOnCardReturn()
})

function watchCheckoutCompletion() {
  usePendingTopup().startPendingTopup()
  step.value = 'checkoutOpened'
  watchForTopupBalanceUpdate({
    onBalanceIncreased: async () => {
      if (!unmounted) handleClose(false)
    },
    source: {
      current: () => balance.value?.amountMicros ?? null,
      fetch: async () => {
        const [balanceRead, statusRead] = await Promise.allSettled([
          fetchBalance(),
          fetchStatus(),
        ])
        if (balanceRead.status === 'rejected') throw balanceRead.reason
        if (statusRead.status === 'rejected') throw statusRead.reason
        return balance.value?.amountMicros ?? null
      },
    },
  })
}

function stopPayOfferOnCardReturn() {
  stopDefaultCardReturnRefresh?.()
  stopDefaultCardReturnRefresh = null
}

function offerPayOnCardReturn() {
  stopPayOfferOnCardReturn()
  const launchedWorkspace = billingWorkspace.value
  stopDefaultCardReturnRefresh = registerRefreshOnReturn(async () => {
    stopPayOfferOnCardReturn()
    if (step.value !== 'confirm') return
    if (billingWorkspace.value !== launchedWorkspace) {
      return
    }
    checkoutRecovery.value = null
  })
}

async function setDefaultCard() {
  if (paymentLocked.value) return
  const portalTab = reserveBillingTab()
  openingDefaultCardPortal.value = true
  try {
    const { url } = await billingApi.getPaymentPortalUrl(
      window.location.href,
      'payment_method_update',
    )
    if (unmounted) {
      portalTab?.close()
      return
    }
    if (!url) return reportDefaultCardPortalFailure(portalTab)
    if (!portalTab) {
      blockedDefaultCardUrl.value = url
      step.value = 'defaultCardBlocked'
      return
    }
    portalTab.navigate(url)
    offerPayOnCardReturn()
  } catch {
    reportDefaultCardPortalFailure(portalTab)
  } finally {
    openingDefaultCardPortal.value = false
  }
}

function followBlockedDefaultCardLink() {
  step.value = 'confirm'
  offerPayOnCardReturn()
}

function reportDefaultCardPortalFailure(portalTab: BillingTab | null) {
  portalTab?.close()
  if (unmounted) return
  toast.error(t('credits.topUp.setDefaultCardError'), {
    description: t('credits.topUp.unknownError'),
  })
}

async function continueToCheckout() {
  if (!(canTopUp.value && isValidAmount.value && !paymentLocked.value)) {
    return
  }
  if ((await openCheckoutInReservedTab()) === 'failed') {
    checkoutRecovery.value = 'failed'
  }
}

async function retryBlockedCheckout() {
  if (!canTopUp.value || loading.value) return
  const returnStep = stepBeforeCheckoutBlocked.value
  if ((await openCheckoutInReservedTab()) !== 'failed') return
  step.value = returnStep
  if (returnStep === 'checkoutOpened') checkoutReopenFailed.value = true
  else checkoutRecovery.value = 'failed'
}

async function reopenCheckout() {
  if (!canTopUp.value || loading.value) return
  checkoutReopenFailed.value = false
  if ((await openCheckoutInReservedTab()) === 'failed')
    checkoutReopenFailed.value = true
}

async function openCheckoutInReservedTab(): Promise<
  'opened' | 'blocked' | 'failed' | 'abandoned'
> {
  if (taxClassificationRequired.value) return 'abandoned'
  checkoutRefusal.value = null
  const returnUrl = topupCheckoutReturnUrl()
  if (!returnUrl) return 'failed'
  const checkoutTab = reserveBillingTab()
  if (!checkoutTab) {
    if (step.value === 'confirm' || step.value === 'checkoutOpened') {
      stepBeforeCheckoutBlocked.value = step.value
    }
    step.value = 'checkoutBlocked'
    return 'blocked'
  }
  const scope = new AbortController()
  const workspace = billingWorkspace.value
  checkoutScope = scope
  loading.value = true
  function finishOpening() {
    if (checkoutScope !== scope) return
    checkoutScope = null
    loading.value = false
  }
  scope.signal.addEventListener(
    'abort',
    () => {
      checkoutTab.close()
      finishOpening()
    },
    { once: true },
  )
  try {
    if (!balance.value) await Promise.allSettled([fetchBalance()])
    if (scope.signal.aborted) return 'abandoned'
    const { url: checkoutUrl } = await createHostedCheckout(
      payAmount.value * 100,
      returnUrl,
      scope.signal,
    )
    if (scope.signal.aborted) return 'abandoned'
    checkoutTab.navigate(checkoutUrl)
    watchCheckoutCompletion()
    return 'opened'
  } catch (error) {
    if (scope.signal.aborted) return 'abandoned'
    checkoutTab.close()
    if (
      error instanceof WorkspaceApiError &&
      error.code === TOPUP_TAX_CLASSIFICATION_REQUIRED
    ) {
      refusedTaxWorkspace.value = workspace
      return 'failed'
    }
    console.error('Hosted top-up checkout failed to open', error)
    checkoutRefusal.value = purchaseRefusalMessage(error)
    return 'failed'
  } finally {
    finishOpening()
  }
}

/**
 * The terminal a response's status implies. A synchronous `failed` is a
 * declined charge, not a pre-attempt rejection; a `pending` one is the
 * poller's to report once it settles.
 */
const RESPONSE_TERMINALS: Record<
  CreateTopupResponse['status'],
  BillingOperationTerminal | undefined
> = {
  completed: { stage: 'succeeded', outcome: 'success' },
  failed: {
    stage: 'failed',
    outcome: 'failure',
    failure_category: 'provider_decline',
  },
  pending: undefined,
}

function reportResponseTerminal(
  response: CreateTopupResponse,
  attemptStartedAt: number,
) {
  const terminal =
    response instanceof UncreditedTopupResponse
      ? response.terminal
      : RESPONSE_TERMINALS[response.status]
  if (terminal) {
    reportTerminal(attemptStartedAt, terminal, response.billing_op_id)
  }
}

function reportTerminal(
  attemptStartedAt: number,
  terminal: BillingOperationTerminal,
  billingOpId?: string,
) {
  const attempt = {
    ...(billingOpId ? { billing_op_id: billingOpId } : {}),
    duration_ms: Date.now() - attemptStartedAt,
  }
  // No timeout stage on the top-up funnel; the poller reports it as failed too.
  telemetry?.trackBillingEvent(
    terminal.stage === 'succeeded'
      ? {
          operation: 'topup',
          stage: 'succeeded',
          outcome: 'success',
          payment_intent_source: source,
          ...attempt,
        }
      : {
          operation: 'topup',
          stage: 'failed',
          outcome: 'failure',
          payment_intent_source: source,
          failure_category: terminal.failure_category,
          ...attempt,
        },
  )
  telemetry?.trackBillingEvent({
    operation: 'operation',
    operation_type: 'topup',
    billing_client: billingClient,
    ...terminal,
    ...attempt,
  })
}

function purchaseRefusalMessage(error: unknown): string | null {
  if (
    addCreditsRefusalFor(topupCheckoutFailure(error)).kind ===
    'amount_above_max'
  )
    return t('credits.topUp.amountAboveMax')
  return error instanceof WorkspaceApiError &&
    error.code !== undefined &&
    PURCHASE_REFUSAL_SERVER_CODES.includes(error.code)
    ? error.message
    : null
}

function purchaseErrorDetail(error?: unknown): string {
  const refusal = purchaseRefusalMessage(error)
  if (refusal !== null) return refusal
  const code = error instanceof WorkspaceApiError ? error.code : undefined
  // Only one billing operation is open at a time, so this refusal means the
  // previous purchase has not settled or expired yet — not that anything failed.
  if (code === 'SUBSCRIPTION_CHANGE_IN_PROGRESS') {
    return t('credits.topUp.changeInProgressError')
  }
  return t('credits.topUp.purchaseErrorDetail', {
    error: getErrorMessage(error) ?? t('credits.topUp.unknownError'),
  })
}
</script>
