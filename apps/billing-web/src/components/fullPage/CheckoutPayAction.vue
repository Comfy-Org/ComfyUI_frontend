<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { PendingBillingOperation } from '@comfyorg/account-core/billing'
import { CheckoutTermsNote } from '@comfyorg/account-ui/billing/checkout'
import { buttonVariants } from '@comfyorg/design-system/button.variants'
import { cn } from '@comfyorg/tailwind-utils'

import type { InlineOutcome, SubmitPhase } from '@/checkout/checkoutPage'
import { isChallengeReopenable } from '@/checkout/checkoutPage'
import { unbrokenDate } from '@/checkout/longDate'
import { supportLinkFor, supportLinkWithCode } from '@/checkout/payVerdict'
import { termsCopy } from '@/checkout/termsCopy'
import type { PlanPurchase } from '@/checkout/summaryLedger'
import CancelPaymentControl from '@/components/fullPage/CancelPaymentControl.vue'
import InlineOutcomeCard from '@/components/fullPage/InlineOutcomeCard.vue'
import type { KeepSubscriptionConsent } from '@/components/fullPage/KeepSubscriptionNotice.vue'
import KeepSubscriptionNotice from '@/components/fullPage/KeepSubscriptionNotice.vue'

/** What the last Pay left, and the consent a plan set to end needs, around the button. */
export interface PayContext {
  readonly outcome?: Exclude<InlineOutcome, { kind: 'reconciling' }>
  readonly consent?: KeepSubscriptionConsent
  /** Another way to pay follows Pay and carries the terms note under it. */
  readonly termsBelow?: boolean
}

const {
  disabled,
  loading = false,
  phase,
  locked = false,
  reopening = false,
  outcome,
  consent,
  termsBelow = false,
  purchase = 'subscribe',
} = defineProps<
  PayContext & {
    /** A top-up buys credits once, so it authorizes no recurring charge. */
    purchase?: PlanPurchase | 'credits' | 'hostedCredits' | 'reviewEnrollment'
    disabled: boolean
    loading?: boolean
    /** The submit area's phase; only the visible pay action carries one, so the page has one live region. */
    phase?: SubmitPhase
    /** Money is on its way, so the consent it was sent with stands. */
    locked?: boolean
    /** The page is re-opening the challenge on its own; offering it too would flash. */
    reopening?: boolean
  }
>()

const emit = defineEmits<{
  confirmReactivation: [confirmed: boolean]
  consentMissing: []
  cancel: []
  continueVerification: []
}>()

const { d, t, te } = useI18n()

/** A plan authorizes a charge each period; a top-up authorizes one. */
const PURCHASE_COPY = {
  subscribe: {
    pay: 'checkout.payAndSubscribe',
    agreement: 'checkout.fullPage.terms.agreement',
  },
  upgrade: {
    pay: 'checkout.fullPage.confirmUpgrade',
    agreement: 'checkout.fullPage.terms.agreement',
  },
  change: {
    pay: 'checkout.fullPage.confirmChange',
    agreement: 'checkout.fullPage.terms.agreement',
  },
  reviewEnrollment: {
    pay: 'checkout.fullPage.autoTopUp.reviewTerms',
    agreement: 'checkout.fullPage.terms.agreementOnce',
  },
  hostedCredits: {
    pay: 'checkout.fullPage.carriedBalance.continue',
    agreement: 'checkout.fullPage.terms.agreementOnce',
  },
  credits: {
    pay: 'checkout.fullPage.payForCredits',
    agreement: 'checkout.fullPage.terms.agreementOnce',
  },
} as const

const payLabel = computed(() => t(PURCHASE_COPY[purchase].pay))

const terms = computed(() => termsCopy(t, PURCHASE_COPY[purchase].agreement))

/** Support is for a payment that failed; a notice over a fresh price is not one. */
const supportLink = computed(() =>
  outcome !== undefined &&
  ('operationId' in outcome ||
    (outcome.kind === 'processing_error' && 'code' in outcome))
    ? supportLinkFor(outcome)
    : phase?.kind === 'unknown' && phase.operationId
      ? supportLinkWithCode(phase.operationId)
      : undefined,
)

/** Pay without the tick submits nothing and hands the click back to the consent. */
function guardConsent(event: Event) {
  if (consent === undefined || consent.state === 'confirmed') return
  event.preventDefault()
  emit('consentMissing')
}

function challengeFootnote(operation: PendingBillingOperation): string {
  const deadline = new Date(operation.authenticationDeadline ?? '')
  if (Number.isNaN(deadline.getTime()))
    return t('checkout.fullPage.phase.challenge')
  return t('checkout.fullPage.phase.challengeVerifyBy', {
    date: unbrokenDate(d(deadline, { month: 'long', day: 'numeric' })),
    time: unbrokenDate(d(deadline, { hour: 'numeric', minute: '2-digit' })),
  })
}

/** The line above Pay for a phase in flight; empty at rest so the live region stays mounted. */
const footnote = computed(() => {
  if (
    phase === undefined ||
    phase.kind === 'capture' ||
    phase.kind === 'payment_action' ||
    phase.kind === 'unknown'
  )
    return ''
  if (phase.kind === 'challenge') return challengeFootnote(phase.operation)
  if (phase.kind === 'processing')
    return t('checkout.fullPage.phase.processing')
  const named = `checkout.fullPage.phase.methods.${phase.method}`
  return te(named)
    ? t('checkout.fullPage.phase.redirecting', { method: t(named) })
    : t('checkout.fullPage.phase.redirectingUnnamed')
})

const paymentAction = computed(() =>
  phase?.kind === 'challenge' || phase?.kind === 'payment_action'
    ? phase
    : undefined,
)
const challenge = computed(() => paymentAction.value?.operation)
const cancel = computed(() =>
  phase?.kind === 'processing' ? phase.cancel : paymentAction.value?.cancel,
)

const canceling = computed(() => cancel.value === 'canceling')

/** A challenge the page is not showing, and is not about to, turns Pay into the one way back to it. */
const reopenable = computed(
  () =>
    !reopening &&
    challenge.value !== undefined &&
    isChallengeReopenable(challenge.value),
)

const continueLabel = computed(() => {
  const operation = challenge.value
  return t(
    operation?.actionUrl && operation.authenticationState !== 'requires_action'
      ? 'checkout.fullPage.phase.finishPayment'
      : 'checkout.fullPage.phase.completeVerification',
  )
})

const PRIMARY_BUTTON =
  'flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-foreground px-4 text-sm font-semibold text-background transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-secondary focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'
</script>

<template>
  <div class="flex flex-col gap-6">
    <InlineOutcomeCard
      v-if="outcome"
      :key="`${outcome.kind}:${'operationId' in outcome ? outcome.operationId : ''}`"
      :outcome
    />
    <KeepSubscriptionNotice
      v-if="consent"
      :consent
      :locked
      @confirm="emit('confirmReactivation', $event)"
    />
    <div class="flex flex-col gap-4">
      <p
        v-if="phase"
        role="status"
        aria-live="polite"
        :class="
          cn(
            'm-0 text-center text-xs/4 text-muted-foreground',
            footnote === '' && 'sr-only',
          )
        "
        data-testid="checkout-phase-footnote"
      >
        {{ footnote }}
      </p>
      <button
        v-if="reopenable"
        type="button"
        :disabled="canceling"
        :class="PRIMARY_BUTTON"
        @click="emit('continueVerification')"
      >
        {{ continueLabel }}
      </button>
      <button
        v-else
        type="submit"
        :disabled="disabled || loading"
        :aria-busy="loading"
        :class="PRIMARY_BUTTON"
        @click="guardConsent"
      >
        <i
          v-if="loading"
          class="icon-[lucide--loader-circle] motion-safe:animate-spin"
          aria-hidden="true"
        />
        <span :class="cn(loading && 'sr-only')">
          {{ payLabel }}
        </span>
      </button>
      <CancelPaymentControl
        v-if="cancel"
        :offer="cancel"
        @cancel="emit('cancel')"
      />
      <a
        v-if="supportLink"
        :href="supportLink"
        :class="
          cn(
            buttonVariants({ variant: 'tertiary', size: 'lg' }),
            'w-full font-semibold no-underline',
          )
        "
      >
        {{ t('checkout.fullPage.outcome.contactSupport') }}
      </a>
      <CheckoutTermsNote v-if="!termsBelow" :copy="terms" />
    </div>
  </div>
</template>
