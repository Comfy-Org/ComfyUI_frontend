<template>
  <div
    :class="
      cn(
        'flex max-h-[calc(100dvh-2rem)] min-h-0 w-[min(400px,95vw)] flex-col rounded-2xl border bg-background text-sm text-foreground shadow-md',
        ui.root,
      )
    "
    data-testid="add-credits-dialog"
    :data-step="state.step"
  >
    <div
      :class="
        cn('flex shrink-0 items-center justify-between px-4 pt-4', ui.header)
      "
    >
      <component
        :is="titleAs"
        :class="cn('m-0 text-base font-normal', ui.title)"
      >
        {{ title }}
      </component>
      <button
        type="button"
        :class="
          cn(
            buttonVariants({ variant: 'muted-textonly', size: 'icon' }),
            ui.close,
          )
        "
        :aria-label="translate('close')"
        @click="emit('close')"
      >
        <i class="icon-[lucide--x]" aria-hidden="true" />
      </button>
    </div>

    <AddCreditsBlockedStep
      v-if="blockedCheckout"
      v-bind="blockedCheckout"
      :can-reissue="dialog.canReopen.value"
      :support-url
      :translate
      :ui
      @follow="dialog.followBlockedLink"
      @reissue="dialog.reopenCheckout"
    />
    <AddCreditsAmountStep
      v-else-if="dialog.amountView.value"
      :view="dialog.amountView.value"
      :quote="dialog.quote.value"
      :bounds
      :negative-balance-credits
      :plan-line
      :can-choose-plan
      :support-url
      :translate
      :format
      :ui
      @preset="pickPreset"
      @type="typeAmount"
      @continue="dialog.continueToCheckout"
      @choose-plan="emit('choosePlan')"
    >
      <template #description><slot name="description" /></template>
      <template #autoTopUp>
        <AddCreditsAutoTopUpCard
          v-if="autoTopUpOffer.kind === 'checkbox' && billingLink"
          v-model:checked="autoTopUpFields.checked.value"
          :rules="autoTopUpOffer.rules"
          :default-card="autoTopUpOffer.defaultCard"
          :limit-includes-tax="autoTopUpOffer.limitIncludesTax ?? false"
          :input="autoTopUpFields.input.value"
          :values="autoTopUpFields.values.value"
          :errors="autoTopUpFields.errors.value"
          :billing-url="billingLink"
          :locked="dialog.amountView.value?.locked ?? false"
          :translate
          :format
          :ui
          @edit="autoTopUpFields.edit"
          @open-billing="openBilling"
        />
        <p
          v-else-if="autoTopUpOffer.kind === 'on' && billingLink"
          :class="cn('m-0 text-muted-foreground', ui.line)"
          data-testid="add-credits-auto-top-up-is-on"
        >
          {{ translate('autoTopUp.isOn') }}
          <AddCreditsBillingLink
            :to="billingLink"
            rel="noopener noreferrer"
            inline
            @click="openBilling"
            >{{ translate('autoTopUp.manage')
            }}<i
              class="ml-0.5 icon-[lucide--arrow-up-right] size-3"
              aria-hidden="true"
          /></AddCreditsBillingLink>
        </p>
      </template>
      <template #notice="scope"><slot name="notice" v-bind="scope" /></template>
      <template #extra><slot name="extra" /></template>
    </AddCreditsAmountStep>
    <AddCreditsOpenedStep
      v-else-if="state.step === 'checkout_opened'"
      :amount-cents="state.amountCents"
      :credits="openedCredits"
      :tax-at-checkout="taxAddedAtCheckout(dialog.openedQuote.value)"
      :refusal="state.refusal"
      :can-reopen="dialog.canReopen.value"
      :support-url
      :translate
      :format
      :ui
      @reopen="dialog.reopenCheckout"
      @close="emit('close')"
    />
    <AddCreditsAutoTopUpResultStep
      v-else-if="autoTopUpResult"
      v-bind="autoTopUpResult"
      :translate
      :format
      :ui
      @close="emit('close')"
      @open-billing="openBilling"
    />
    <AddCreditsAutoTopUpOfferStep
      v-else-if="offerSetupUrl"
      :setup-url="linkTo(offerSetupUrl)"
      :translate
      :ui
      @set-up="setUpAutoTopUp"
      @close="declineAutoTopUp"
    />
  </div>
</template>

<script setup lang="ts">
import type {
  AddCreditsAutoTopUpOffer,
  AddCreditsBounds,
  AddCreditsPendingTopup,
  AddCreditsPlanLine,
  AddCreditsTranslate,
  CapabilityDenialReason,
} from '@comfyorg/account-core/billing'
import {
  ADD_CREDITS_DEFAULT_CENTS,
  ADD_CREDITS_FALLBACK_BOUNDS,
  addCreditsRefusalForDenial,
  initialAddCreditsAmount,
  translateAddCreditsDefault,
} from '@comfyorg/account-core/billing'
import { buttonVariants } from '@comfyorg/design-system/button.variants'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, watch } from 'vue'
import type { Component } from 'vue'

import AddCreditsAmountStep from './AddCreditsAmountStep.vue'
import AddCreditsAutoTopUpCard from './AddCreditsAutoTopUpCard.vue'
import AddCreditsAutoTopUpOfferStep from './AddCreditsAutoTopUpOfferStep.vue'
import AddCreditsAutoTopUpResultStep from './AddCreditsAutoTopUpResultStep.vue'
import AddCreditsBillingLink from './AddCreditsBillingLink.vue'
import AddCreditsBlockedStep from './AddCreditsBlockedStep.vue'
import AddCreditsOpenedStep from './AddCreditsOpenedStep.vue'
import type {
  AddCreditsBillingLinkTarget,
  AddCreditsUi,
} from './addCreditsPresentation'
import { addCreditsFormat, taxAddedAtCheckout } from './addCreditsPresentation'
import { useAddCreditsAutoTopUp } from './useAddCreditsAutoTopUp'
import type { AddCreditsPorts } from './useAddCreditsDialog'
import { useAddCreditsDialog } from './useAddCreditsDialog'

const {
  ports,
  canTopUp,
  topUpDenial,
  minTopupCents,
  maxTopupCents,
  suggestedTopupCents,
  negativeBalanceCredits,
  quoteScope,
  pendingTopup,
  planLine,
  canChoosePlan = false,
  autoTopUp = { kind: 'hidden' },
  billingUrl,
  autoTopUpSetupHidden = false,
  hostOpensBilling = false,
  opensIn = 'tab',
  supportUrl,
  locale,
  translate = translateAddCreditsDefault,
  titleAs = 'h2',
  ui = {},
} = defineProps<{
  ports: AddCreditsPorts
  canTopUp: boolean
  topUpDenial?: CapabilityDenialReason
  minTopupCents?: number
  maxTopupCents?: number
  suggestedTopupCents?: number | null
  negativeBalanceCredits?: number
  /** Names the authenticated account behind the quote, e.g. the workspace; a change requests a fresh quote. */
  quoteScope?: string
  pendingTopup?: AddCreditsPendingTopup
  planLine?: AddCreditsPlanLine
  /** Offers "Choose a plan" in the plan callout; pass the server's `can_open_plans` fact. */
  canChoosePlan?: boolean
  autoTopUp?: AddCreditsAutoTopUpOffer
  billingUrl?: string
  /** Withdraws a setup link the dialog already holds, e.g. once Platform links stop being offered. */
  autoTopUpSetupHidden?: boolean
  /** Renders every billing link as a button, with no URL in the page, for a host that opens billing itself on `openBilling` and `setUpAutoTopUp`. */
  hostOpensBilling?: boolean
  opensIn?: 'tab' | 'browser'
  supportUrl: string
  locale: string
  translate?: AddCreditsTranslate
  titleAs?: string | Component
  ui?: AddCreditsUi
}>()

const emit = defineEmits<{
  close: []
  setUpAutoTopUp: []
  declineAutoTopUp: []
  openBilling: []
  choosePlan: []
}>()

function linkTo<Url extends string | undefined>(
  url: Url,
): Url | AddCreditsBillingLinkTarget {
  return url && hostOpensBilling ? true : url
}

const billingLink = computed(() => linkTo(billingUrl))

function openBilling() {
  if (hostOpensBilling) emit('openBilling')
}

function setUpAutoTopUp() {
  emit('setUpAutoTopUp')
  emit('close')
}

function declineAutoTopUp() {
  emit('declineAutoTopUp')
  emit('close')
}

const bounds = computed<AddCreditsBounds>(() => ({
  minCents: minTopupCents ?? ADD_CREDITS_FALLBACK_BOUNDS.minCents,
  maxCents: maxTopupCents ?? ADD_CREDITS_FALLBACK_BOUNDS.maxCents,
}))

const autoTopUpOffer = computed<AddCreditsAutoTopUpOffer>(() => {
  if (!billingUrl) return { kind: 'hidden' }
  return autoTopUp.kind === 'checkbox' && !ports.activatesAutoTopUp
    ? { kind: 'hidden' }
    : autoTopUp
})

const autoTopUpFields = useAddCreditsAutoTopUp(
  autoTopUpOffer,
  () => dialog.pickedCents.value,
)

const openingAmountCents = computed(() =>
  Math.min(
    suggestedTopupCents ?? ADD_CREDITS_DEFAULT_CENTS,
    bounds.value.maxCents,
  ),
)
let amountEditedByUser = false

const dialog = useAddCreditsDialog({
  ports,
  initialAmount: initialAddCreditsAmount(openingAmountCents.value),
  autoTopUp: autoTopUpFields.request,
  balanceCredits: () => negativeBalanceCredits,
  quoteScope: () => quoteScope,
  facts: () => ({
    bounds: bounds.value,
    canTopUp,
    canTopUpRefusal: addCreditsRefusalForDenial(topUpDenial),
    ...(pendingTopup === undefined ? {} : { pendingTopup }),
  }),
  onUnissuedCheckoutReset: (amount) => {
    if (amount === 'clear') amountEditedByUser = true
    autoTopUpFields.reset()
  },
  onLanded: () => emit('close'),
})
const state = dialog.state

function pickPreset(cents: number) {
  amountEditedByUser = true
  dialog.pickPreset(cents)
}

function typeAmount(input: string) {
  amountEditedByUser = true
  dialog.typeAmount(input)
}

watch(openingAmountCents, (cents) => {
  if (amountEditedByUser) return
  const amount = initialAddCreditsAmount(cents)
  if (amount.kind === 'preset') dialog.pickPreset(amount.cents)
  else dialog.typeAmount(amount.input)
})

const autoTopUpResult = computed(() => {
  const current = state.value
  if (current.step === 'auto_top_up_on')
    return { settings: current.settings, linkUrl: billingLink.value }
  if (current.step === 'auto_top_up_unconfirmed')
    return { unconfirmed: true, linkUrl: billingLink.value }
  if (current.step === 'auto_top_up_failed')
    return {
      consentChanged: current.consentChanged,
      linkUrl: linkTo(
        autoTopUpSetupHidden || current.consentChanged
          ? undefined
          : current.setupUrl,
      ),
    }
  return undefined
})
const offerSetupUrl = computed(() =>
  state.value.step === 'auto_top_up_offer' && !autoTopUpSetupHidden
    ? state.value.setupUrl
    : undefined,
)

watch(
  () => state.value.step === 'auto_top_up_offer' && autoTopUpSetupHidden,
  (withdrawn) => {
    if (withdrawn) emit('close')
  },
)

const format = computed(() => addCreditsFormat(locale))

const blockedCheckout = computed(() => {
  const current = state.value
  if (current.step === 'checkout_blocked')
    return {
      checkoutUrl: current.checkoutUrl,
      reissues: current.checkoutUrl === undefined,
      refusal: current.refusal,
    }
  if (current.step === 'opening' && !current.tabReserved)
    return { checkoutUrl: undefined, refusal: undefined }
  return undefined
})

const title = computed(() => {
  if (state.value.step === 'auto_top_up_on') {
    return translate('autoTopUpOn.title')
  }
  if (state.value.step === 'auto_top_up_failed') {
    return translate('autoTopUpFailed.title')
  }
  if (state.value.step === 'auto_top_up_unconfirmed') {
    return translate('autoTopUpUnconfirmed.title')
  }
  if (state.value.step === 'checkout_opened') {
    return translate(
      opensIn === 'browser' ? 'opened.titleBrowser' : 'opened.title',
    )
  }
  return translate(blockedCheckout.value ? 'blocked.title' : 'title')
})

const openedCredits = computed(() => {
  const quote = dialog.openedQuote.value
  return quote?.status === 'ok' ? format.value.count(quote.credits) : '—'
})
</script>
