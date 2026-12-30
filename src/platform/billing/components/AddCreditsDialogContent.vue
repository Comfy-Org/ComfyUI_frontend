<template>
  <AddCreditsDialog
    :ports
    :can-top-up="canTopUp && !readingActivation"
    :top-up-denial="topUpDenial ?? undefined"
    :min-topup-cents="balance?.minTopupCents"
    :max-topup-cents="balance?.maxTopupCents"
    :suggested-topup-cents="balance?.suggestedTopupAmountCents"
    :negative-balance-credits="negativeBalanceCredits"
    :quote-scope="`${workspaceIdentity.workspaceTransitionGeneration}:${workspaceIdentity.activeWorkspaceId}`"
    :pending-topup="pendingTopup"
    :plan-line="planLine"
    :can-choose-plan="canOpenPlans"
    :auto-top-up="autoTopUpChoice.offer.value"
    :billing-url="autoTopUpChoice.billingUrl.value"
    :host-opens-billing="opensLocalBillingHandoff()"
    :opens-in="handsPopupsToSystemBrowser() ? 'browser' : 'tab'"
    :support-url="billingSupportUrl"
    :locale
    :translate
    :title-as="DialogTitle"
    @close="close"
    @open-billing="autoTopUpChoice.open"
    @set-up-auto-top-up="autoTopUpOffer.open"
    @decline-auto-top-up="autoTopUpOffer.trackDeclined"
    @choose-plan="choosePlan"
  >
    <template v-if="isInsufficientCredits" #description>
      <p class="m-0 text-muted-foreground">
        {{ $t('credits.topUp.insufficientWorkflowMessage') }}
      </p>
    </template>
  </AddCreditsDialog>
</template>

<script setup lang="ts">
import type {
  AddCreditsTranslate,
  AutoTopUpActivation,
  AutoTopUpActivationOutcome,
} from '@comfyorg/account-core/billing'
import {
  addCreditsRefusalFor,
  matchesServerCode,
} from '@comfyorg/account-core/billing'
import type {
  AddCreditsCheckoutResult,
  AddCreditsPorts,
} from '@comfyorg/account-ui/billing'
import { AddCreditsDialog } from '@comfyorg/account-ui/billing'
import DialogTitle from '@comfyorg/design-system/dialog/DialogTitle'
import { useTelemetry } from '@comfyorg/telemetry'
import type { PaymentIntentSource } from '@comfyorg/telemetry/types'
import { computed, nextTick, onMounted, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { centsToCredits } from '@/base/credits/comfyCredits'
import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import {
  addCreditsPendingTopup,
  topupCheckoutFailure,
} from '@/platform/billing/addCredits/addCreditsFacts'
import {
  purchaseActivationOutcome,
  readAutoTopUpActivation,
  waitForPurchaseActivation,
} from '@/platform/billing/addCredits/autoTopUpActivation'
import { billingWebTopupUrl } from '@/platform/billing/addCredits/billingWebTopup'
import { billingApi } from '@/platform/billing/api/billingApi'
import { reserveBillingTab } from '@/platform/billing/billingTab'
import { watchForTopupBalanceUpdate } from '@/platform/billing/composables/topupBalanceRefresh'
import { useAddCreditsAutoTopUpOffer } from '@/platform/billing/composables/useAddCreditsAutoTopUpOffer'
import { useAutoTopUpSetupOffer } from '@/platform/billing/composables/useAutoTopUpSetupOffer'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { usePendingTopup } from '@/platform/billing/composables/usePendingTopup'
import { useProcessingTopupPayment } from '@/platform/billing/composables/useProcessingTopupPayment'
import { useTopupOperation } from '@/platform/billing/composables/useTopupOperation'
import { useAddCreditsPlanLine } from '@/platform/billing/composables/useTopUpPlanCreditCopy'
import {
  issueLocalBillingHandoff,
  reserveBillingHandoffTab,
} from '@/platform/billing/localBillingHandoff'
import { opensLocalBillingHandoff } from '@/platform/billing/localBillingWebEnabled'
import { useBillingDialogsAccess } from '@/platform/billing/subscription/composables/billingDialogsAccess'
import { topupCheckoutReturnUrl } from '@/platform/billing/topupCheckoutReturnUrl'
import type { CheckoutJourneyRecord } from '@/platform/billing/utils/checkoutJourney'
import {
  getActiveCheckoutJourney,
  resolveCheckoutAssignment,
  resolveCheckoutJourney,
  resolveEntrySource,
} from '@/platform/billing/utils/checkoutJourney'
import {
  handOffCheckoutJourney,
  trackCheckoutJourneyPhase,
  useCheckoutJourneyExit,
} from '@/platform/billing/utils/checkoutJourneyTelemetry'
import { handsPopupsToSystemBrowser } from '@/platform/distribution/desktopBrowser'
import { buildSupportUrl } from '@/platform/support/config'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import { api } from '@/scripts/api'
import { useDialogStore } from '@/stores/dialogStore'

const { isInsufficientCredits = false, source } = defineProps<{
  isInsufficientCredits?: boolean
  source?: PaymentIntentSource
}>()

const authStore = useAuthStore()
const billingSupportUrl = computed(() =>
  buildSupportUrl('billing', {
    email: authStore.userEmail,
    userId: authStore.userId,
  }),
)

const { t, locale } = useI18n()
const translate: AddCreditsTranslate = (key, params = {}) =>
  t(`addCreditsDialog.${key}`, params)

const dialogStore = useDialogStore()
const toast = useToast()
const { flags } = useFeatureFlags()
const telemetry = useTelemetry()
const workspaceIdentity = useWorkspaceIdentity()
const { balance, fetchBalance, fetchStatus } = useBillingContext()
const { canTopUp, topUpDenial, canOpenPlans } = useBillingCapabilities()
const autoTopUpOffer = useAutoTopUpSetupOffer()
const autoTopUpChoice = useAddCreditsAutoTopUpOffer()
const { payment: processingPayment } = useProcessingTopupPayment()
const {
  topupOperation,
  createHostedCheckout,
  openTopupPurchase,
  readTopupPurchaseReceipt,
  quoteTopup,
} = useTopupOperation()
const planLine = useAddCreditsPlanLine()

const negativeBalanceCredits = computed(() => {
  const info = balance.value
  const cents = info?.effectiveBalanceMicros
  if (cents === undefined || cents >= 0) return undefined
  if (info?.effectiveBalanceAuthoritative === false) return undefined
  return centsToCredits(-cents)
})

const pendingTopup = computed(() =>
  addCreditsPendingTopup(topupOperation.value, processingPayment.value),
)

let paymentWatched = false
const readingActivation = shallowRef(false)
let ownedJourney: CheckoutJourneyRecord | null = null
let checkoutReached = false

function activeOwnedJourney(): CheckoutJourneyRecord | null {
  const active = getActiveCheckoutJourney()
  return ownedJourney !== null && active?.journey_id === ownedJourney.journey_id
    ? active
    : null
}

function trackTopupStarted(amountCents: number): void {
  telemetry?.trackBillingEvent({
    operation: 'topup',
    stage: 'started',
    outcome: 'pending',
    payment_intent_source: source,
    amount_cents: amountCents,
    plan_line: planLine.value ?? 'none',
    hosted_checkout_required: currentQuote(amountCents)?.hostedCheckoutRequired,
  })
  if (checkoutReached) return
  const journey = activeOwnedJourney()
  if (journey) trackCheckoutJourneyPhase(journey, { phase: 'submitted' })
}

function trackTopupCheckoutFailed(startedAt: number): void {
  telemetry?.trackBillingEvent({
    operation: 'topup',
    stage: 'failed',
    outcome: 'failure',
    payment_intent_source: source,
    failure_category: 'unknown',
    duration_ms: Date.now() - startedAt,
  })
}

interface OwnedCheckout {
  readonly generation: number
  readonly purchaseId?: string
  readonly activationSessionId?: string
  readonly enrollmentRequested?: boolean
}
let ownedCheckout: OwnedCheckout | undefined
function ownsCheckout(
  checkout: OwnedCheckout | undefined,
): checkout is OwnedCheckout {
  return (
    checkout?.generation === workspaceIdentity.workspaceTransitionGeneration
  )
}

const opensHandoff = opensLocalBillingHandoff()

function needsCheckoutRestart(): boolean {
  if (opensLocalBillingHandoff() !== opensHandoff) return true
  return ownedCheckout !== undefined && !ownsCheckout(ownedCheckout)
}

async function restartAddCredits(): Promise<void> {
  close()
  await nextTick()
  await useBillingDialogsAccess().showTopUpCreditsDialog({
    isInsufficientCredits,
    source,
  })
}

async function createHandoffCheckout(
  amountCents: number,
  signal: AbortSignal,
  autoTopUp: AutoTopUpActivation | undefined,
): ReturnType<AddCreditsPorts['createCheckout']> {
  const generation = workspaceIdentity.workspaceTransitionGeneration
  const issued = await issueLocalBillingHandoff(
    { intent: 'top-up', amountCents, autoTopUp },
    signal,
  )
  if (signal.aborted || !ownsCheckout({ generation }))
    return { status: 'error', refusal: { kind: 'checkout_failed' } }
  if (issued.status === 'error') {
    return {
      status: 'error',
      refusal: {
        kind: 'checkout_failed',
        ...(issued.message === undefined
          ? {}
          : { serverMessage: issued.message }),
      },
    }
  }
  ownedCheckout = { generation, enrollmentRequested: autoTopUp !== undefined }
  return { status: 'ok', url: issued.url }
}

let popupBlocked = false
let quotedPayment:
  | {
      amountCents: number
      generation: number
      configured: boolean
      hostedCheckoutRequired: boolean | undefined
    }
  | undefined
interface CheckoutPurchase {
  required: boolean
  generation: number
  amountCents: number
  selection: AutoTopUpActivation | undefined
  link: { purchaseId: string; url: string } | undefined
}

let checkoutPurchase: CheckoutPurchase | undefined

function currentPurchase(amountCents: number) {
  return ownsCheckout(checkoutPurchase) &&
    checkoutPurchase.amountCents === amountCents
    ? checkoutPurchase
    : undefined
}

async function reopenPurchase(
  retry: CheckoutPurchase,
  link: NonNullable<CheckoutPurchase['link']>,
  signal: AbortSignal,
): Promise<AddCreditsCheckoutResult | undefined> {
  const receipt = await readTopupPurchaseReceipt(link.purchaseId, signal)
  if (signal.aborted || !ownsCheckout(retry) || retry !== checkoutPurchase)
    return { status: 'error', refusal: { kind: 'checkout_failed' } }
  if (receipt?.status === 'superseded') {
    checkoutPurchase = undefined
    ownedCheckout = undefined
    toast.info(t('addCreditsDialog.purchaseReplaced'))
    void restartAddCredits()
    return { status: 'error', refusal: { kind: 'checkout_failed' } }
  }
  if (receipt?.status === 'expired') return undefined
  if (!retry.required && receipt?.status === 'open') return undefined
  trackTopupStarted(retry.amountCents)
  return { status: 'ok', url: link.url }
}

function reservePurchaseTab() {
  const tab = reserveBillingTab()
  if (tab === null) popupBlocked = true
  return tab
}

function currentQuote(amountCents: number) {
  return quotedPayment?.amountCents === amountCents &&
    ownsCheckout(quotedPayment)
    ? quotedPayment
    : undefined
}

function opensBillingWeb(amountCents: number): boolean {
  return (
    !popupBlocked &&
    currentQuote(amountCents)?.configured === true &&
    flags.unifiedBillingSettingsEnabled &&
    !handsPopupsToSystemBrowser()
  )
}

async function billingWebPurchaseLink(
  amountCents: number,
  signal: AbortSignal,
  autoTopUp: AutoTopUpActivation | undefined,
  requiresEnrollment: boolean,
) {
  const purchase = await openTopupPurchase(amountCents, signal, autoTopUp)
  if (purchase && 'refusal' in purchase) return purchase
  if (!purchase || (requiresEnrollment && !purchase.offersEnrollment))
    return undefined
  const url = billingWebTopupUrl(
    amountCents,
    autoTopUp,
    workspaceIdentity.activeWorkspaceId ?? undefined,
    purchase.purchaseId,
  )
  return url === undefined
    ? undefined
    : { url, purchaseId: purchase.purchaseId }
}

function handleMissingPurchase(
  amountCents: number,
  signal: AbortSignal,
  autoTopUp: AutoTopUpActivation | undefined,
  requiresPurchase: boolean,
): AddCreditsCheckoutResult | Promise<AddCreditsCheckoutResult> {
  if (!requiresPurchase)
    return createHostedTopupCheckout(amountCents, signal, autoTopUp)
  if (autoTopUp === undefined)
    return { status: 'error', refusal: { kind: 'checkout_failed' } }
  return {
    status: 'error',
    refusal: {
      kind: 'checkout_failed',
      serverMessage: t('addCreditsDialog.checkoutFailed.enrollment'),
    },
  }
}

async function openBillingWebCheckout(
  amountCents: number,
  signal: AbortSignal,
  autoTopUp: AutoTopUpActivation | undefined,
  requiresPurchase: boolean,
): ReturnType<AddCreditsPorts['createCheckout']> {
  const checkout = {
    generation: workspaceIdentity.workspaceTransitionGeneration,
    enrollmentRequested: autoTopUp !== undefined,
  }
  if (!balance.value) await Promise.allSettled([fetchBalance()])
  if (signal.aborted || !ownsCheckout(checkout))
    return { status: 'error', refusal: { kind: 'checkout_failed' } }
  const link = await billingWebPurchaseLink(
    amountCents,
    signal,
    autoTopUp,
    requiresPurchase && autoTopUp !== undefined,
  )
  if (signal.aborted || !ownsCheckout(checkout))
    return { status: 'error', refusal: { kind: 'checkout_failed' } }
  if (link && 'refusal' in link) return link
  checkoutPurchase =
    requiresPurchase || link
      ? {
          required: requiresPurchase,
          generation: checkout.generation,
          amountCents,
          selection: autoTopUp,
          link,
        }
      : undefined
  if (!link)
    return handleMissingPurchase(
      amountCents,
      signal,
      autoTopUp,
      requiresPurchase,
    )
  ownedCheckout = { ...checkout, purchaseId: link.purchaseId }
  return { status: 'ok', url: link.url }
}

async function createHostedTopupCheckout(
  amountCents: number,
  signal: AbortSignal,
  autoTopUp: AutoTopUpActivation | undefined,
): ReturnType<AddCreditsPorts['createCheckout']> {
  const returnUrl = topupCheckoutReturnUrl()
  if (!returnUrl) {
    return { status: 'error', refusal: { kind: 'checkout_failed' } }
  }
  const generation = workspaceIdentity.workspaceTransitionGeneration
  try {
    if (!balance.value) await Promise.allSettled([fetchBalance()])
    if (signal.aborted || !ownsCheckout({ generation }))
      return { status: 'error', refusal: { kind: 'checkout_failed' } }
    const { url, sessionId } = await createHostedCheckout(
      amountCents,
      returnUrl,
      signal,
      autoTopUp,
    )
    const checkout = {
      generation,
      activationSessionId: autoTopUp && sessionId,
    }
    if (signal.aborted || !ownsCheckout(checkout)) {
      return { status: 'error', refusal: { kind: 'checkout_failed' } }
    }
    checkoutPurchase = undefined
    ownedCheckout = checkout
    return { status: 'ok', url }
  } catch (error) {
    const failure = topupCheckoutFailure(error)
    if (
      autoTopUp &&
      !signal.aborted &&
      generation === workspaceIdentity.workspaceTransitionGeneration &&
      'serverCode' in failure &&
      matchesServerCode(failure, 'TOPUP_ENROLLMENT_PURCHASE_REQUIRED')
    )
      return openBillingWebCheckout(amountCents, signal, autoTopUp, true)
    return { status: 'error', refusal: addCreditsRefusalFor(failure) }
  }
}

function createNewCheckout(
  amountCents: number,
  signal: AbortSignal,
  autoTopUp: AutoTopUpActivation | undefined,
  requiresPurchase: boolean,
): ReturnType<AddCreditsPorts['createCheckout']> {
  if (opensHandoff) return createHandoffCheckout(amountCents, signal, autoTopUp)
  if (requiresPurchase || opensBillingWeb(amountCents))
    return openBillingWebCheckout(
      amountCents,
      signal,
      autoTopUp,
      requiresPurchase,
    )
  return createHostedTopupCheckout(amountCents, signal, autoTopUp)
}

const ports: AddCreditsPorts = {
  async quote(amountCents, signal) {
    quotedPayment = undefined
    const generation = workspaceIdentity.workspaceTransitionGeneration
    const quoted = await quoteTopup(amountCents, signal)
    if (
      signal.aborted ||
      generation !== workspaceIdentity.workspaceTransitionGeneration
    )
      return { status: 'error' }
    if (quoted === null) return { status: 'error' }
    if ('refusal' in quoted) return quoted
    quotedPayment = {
      amountCents,
      generation,
      configured: quoted.paymentConfigured,
      hostedCheckoutRequired: quoted.hostedCheckoutRequired,
    }
    const { credits, balanceAfter, hostedCheckoutRequired } = quoted
    return {
      status: 'ok',
      credits,
      ...(balanceAfter === undefined ? {} : { balanceAfter }),
      ...(hostedCheckoutRequired === undefined
        ? {}
        : { hostedCheckoutRequired }),
    }
  },
  get activatesAutoTopUp() {
    return autoTopUpChoice.activatesAtCheckout()
  },
  singleUseCheckout: opensHandoff,
  async createCheckout(amountCents, signal, autoTopUp) {
    telemetry?.trackBillingEvent({
      operation: 'topup',
      stage: 'intent',
      outcome: 'pending',
      payment_intent_source: source,
    })
    if (needsCheckoutRestart()) {
      void restartAddCredits()
      return { status: 'error', refusal: { kind: 'checkout_failed' } }
    }
    const retry = currentPurchase(amountCents)
    if (retry?.link && retry.selection === autoTopUp) {
      const reopened = await reopenPurchase(retry, retry.link, signal)
      if (reopened) return reopened
      if (signal.aborted || !ownsCheckout(retry))
        return { status: 'error', refusal: { kind: 'checkout_failed' } }
    }
    const requiresPurchase =
      retry?.required === true ||
      (autoTopUp !== undefined &&
        currentQuote(amountCents)?.hostedCheckoutRequired === true)
    const startedAt = Date.now()
    trackTopupStarted(amountCents)
    const result = await createNewCheckout(
      amountCents,
      signal,
      autoTopUp,
      requiresPurchase,
    )
    if (result.status === 'error' && !signal.aborted)
      trackTopupCheckoutFailed(startedAt)
    return result
  },
  reserveTab: opensHandoff ? reserveBillingHandoffTab : reservePurchaseTab,
  watchPayment(landed, paymentChanged) {
    if (!ownsCheckout(ownedCheckout)) return () => {}
    paymentWatched = true
    usePendingTopup().startPendingTopup()
    const scope = new AbortController()
    const stopOnWorkspaceChange = watch(
      () => workspaceIdentity.workspaceTransitionGeneration,
      () => scope.abort(),
    )
    async function finishActivation(
      checkout: OwnedCheckout,
      read: () => Promise<AutoTopUpActivationOutcome | 'retry' | undefined>,
    ): Promise<'retry' | void> {
      readingActivation.value = true
      try {
        const outcome = await read().catch(() => null)
        if (scope.signal.aborted || !ownsCheckout(checkout)) return
        if (checkout !== ownedCheckout || outcome === 'retry') return 'retry'
        if (outcome !== null) landed(outcome ?? { status: 'unconfirmed' })
      } finally {
        readingActivation.value = false
      }
    }

    async function readHostedReceipt(
      checkout: OwnedCheckout,
      sessionId: string,
      signal: AbortSignal,
    ) {
      const receipt = await billingApi.getTopupCheckout(sessionId, signal)
      if (
        signal.aborted ||
        checkout !== ownedCheckout ||
        !ownsCheckout(checkout) ||
        receipt.session_id !== sessionId
      )
        return undefined
      switch (receipt.state) {
        case 'payment_processing':
          paymentChanged('processing')
          return undefined
        case 'failed':
        case 'expired':
          paymentChanged('failed')
          return undefined
        case 'fulfilled':
        case 'credits_applying':
          paymentChanged('paid')
          return receipt
        case 'open':
          return undefined
      }
    }

    let warnedFor: OwnedCheckout | undefined
    async function verifyPurchase(
      checkout: OwnedCheckout,
      purchaseId: string,
    ): Promise<'retry' | void> {
      const receipt = await readTopupPurchaseReceipt(
        purchaseId,
        scope.signal,
      ).catch(() => undefined)
      if (scope.signal.aborted || !ownsCheckout(checkout)) return
      if (checkout !== ownedCheckout) return 'retry'
      if (!receipt && warnedFor !== checkout) {
        warnedFor = checkout
        toast.warning(t('addCreditsDialog.paymentUnverified'))
      }
      if (receipt?.status !== 'paid') return 'retry'
      if (!checkout.enrollmentRequested) return landed()
      if (receipt.autoTopUpActivation !== 'pending')
        return landed(purchaseActivationOutcome(receipt))
      paymentChanged('paid')
      return finishActivation(checkout, () =>
        waitForPurchaseActivation(
          (signal) => readTopupPurchaseReceipt(purchaseId, signal),
          scope.signal,
        ),
      )
    }

    const stop = watchForTopupBalanceUpdate({
      canVerifyReceipt: () =>
        ownsCheckout(ownedCheckout) &&
        (ownedCheckout.purchaseId !== undefined ||
          ownedCheckout.activationSessionId !== undefined),
      onBalanceIncreased: async () => {
        const checkout = ownedCheckout
        if (!ownsCheckout(checkout)) return
        if (checkout.purchaseId !== undefined)
          return verifyPurchase(checkout, checkout.purchaseId)
        const { activationSessionId } = checkout
        if (activationSessionId === undefined)
          return landed(
            checkout.enrollmentRequested
              ? { status: 'unconfirmed' }
              : undefined,
          )
        return finishActivation(checkout, () =>
          readAutoTopUpActivation(
            (signal) =>
              readHostedReceipt(checkout, activationSessionId, signal),
            scope.signal,
          ),
        )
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
    return () => {
      scope.abort()
      stopOnWorkspaceChange()
      stop()
    }
  },
  autoTopUpSetupUrl: autoTopUpOffer.setupUrl,
  ownsCheckout: () => ownsCheckout(ownedCheckout),
  checkoutOpened() {
    if (checkoutReached || !activeOwnedJourney()) return
    checkoutReached = true
    handOffCheckoutJourney()
  },
}

function close() {
  if (!paymentWatched && !topupOperation.value) {
    usePendingTopup().clearPendingTopup()
  }
  dialogStore.closeDialog({ key: 'top-up-credits' })
}

async function choosePlan(): Promise<void> {
  close()
  await nextTick()
  const dialogs = useBillingDialogsAccess()
  const opened = await dialogs.showSubscriptionRequiredDialog({
    reason: 'upgrade_to_add_credits',
  })
  if (!opened) {
    toast.error(t('addCreditsDialog.plansOpenFailed'))
    await dialogs.showTopUpCreditsDialog({ isInsufficientCredits, source })
  }
}

function enterTopupJourney(): void {
  const workspaceId = workspaceIdentity.activeWorkspaceId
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
  if (resolved.status === 'blocked') return
  ownedJourney = resolved.record
  if (resolved.resumed) return

  trackCheckoutJourneyPhase(resolved.record, { phase: 'entered' })
}

onMounted(enterTopupJourney)
useCheckoutJourneyExit()
</script>
