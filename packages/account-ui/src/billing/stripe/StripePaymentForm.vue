<template>
  <form class="flex min-h-0 flex-col gap-6 xl:flex-1" @submit.prevent="submit">
    <div
      v-if="!pageLayout && !addressOnly"
      class="flex items-start justify-between gap-4"
    >
      <div>
        <h3 class="m-0 text-base font-semibold text-foreground">
          {{ copy.paymentMethod }}
        </h3>
        <p class="m-0 mt-1 max-w-md text-sm text-muted-foreground">
          {{ copy.methodChoice }}
        </p>
      </div>
    </div>
    <div
      v-if="configurationError || (!addressOnly && submitError)"
      class="rounded-lg border border-destructive bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      {{ configurationError || submitError }}
    </div>
    <!-- Only the form region scrolls; the header above and the pay action
         below hold their positions regardless of which method is expanded. -->
    <div
      role="group"
      :aria-label="addressOnly ? copy.billingAddress : copy.paymentMethod"
      :inert="locked"
      class="flex flex-col gap-6 xl:min-h-0 xl:flex-1 xl:overflow-x-hidden xl:overflow-y-auto xl:pr-1"
    >
      <div v-show="!addressOnly" ref="paymentElementTarget" />
      <div class="flex flex-col gap-3">
        <h4
          :class="
            cn(
              'm-0 text-foreground',
              pageLayout ? 'text-base font-normal' : 'text-sm font-medium'
            )
          "
        >
          {{ copy.billingAddress }}
        </h4>
        <BillingAddressReview
          v-if="review"
          :address="review.address"
          :copy="review.copy"
          @confirm="emit('billingAddressChange', $event)"
          @edit="editAddress"
        />
        <div v-else ref="addressElementTarget" />
      </div>
      <div
        v-if="!addressOnly && selectedMethodType === 'alipay'"
        class="flex items-start gap-3 rounded-xl bg-background/60 px-4 py-3 text-xs text-muted-foreground"
      >
        <i
          class="mt-0.5 icon-[lucide--shield-check] text-(--success-foreground)"
        />
        <p class="m-0">
          {{ copy.alipayRenewalNote }}
        </p>
      </div>
    </div>
    <slot
      v-if="!addressOnly"
      name="submit"
      :disabled="submitDisabled"
      :loading="isLoading || isSubmitting"
      :verification-pending="verificationPending"
    />
  </form>
</template>

<script setup lang="ts">
/**
 * The provider-bound half of checkout: mounts Stripe's Payment and Address
 * Elements, validates them, and turns them into a confirmation token the
 * caller hands to `subscribe`. Everything host-shaped arrives as an input —
 * the publishable key, the copy, the pay button through the `submit` slot —
 * and every observation leaves as a `phase` event, so the package chooses no
 * design system, no i18n runtime and no telemetry sink.
 */
import type {
  Appearance,
  Stripe,
  StripeAddressElement,
  StripeAddressElementChangeEvent,
  StripeElements,
  StripeError,
  StripePaymentElement
} from '@stripe/stripe-js'
import { loadStripe } from '@stripe/stripe-js/pure'
import {
  computed,
  onBeforeMount,
  onBeforeUnmount,
  onMounted,
  ref,
  watch
} from 'vue'

import type { SubscriptionPreview } from '@comfyorg/account-core/billing'
import { cn } from '@comfyorg/tailwind-utils'

import BillingAddressReview from './BillingAddressReview.vue'
import type {
  StripePaymentCopy,
  StripePaymentPhase,
  StripeSubmitPhase
} from './stripePaymentPhase'

const {
  publishableKey,
  quoteId,
  quoteVersion,
  billingAddressPrefill,
  amountCents,
  currency,
  copy,
  paymentMethodConfigurationId = '',
  isLoading = false,
  verificationPending = false,
  canSubmit = true,
  locked = false,
  themeKey = '',
  pageLayout = false,
  payOnce = false,
  savesCardOffSession = false,
  addressOnly = false
} = defineProps<{
  publishableKey: string
  quoteId?: string
  quoteVersion?: number
  billingAddressPrefill?: SubscriptionPreview['billing_address_prefill']
  amountCents: number
  currency: string
  copy: StripePaymentCopy
  /** Stripe payment method configuration governing which methods a subscription
   *  offers (served per-environment by the preview); paying once is card only. */
  paymentMethodConfigurationId?: string
  isLoading?: boolean
  /** A 3DS verification is pending: the host's own verification action is
   *  primary, so the pay button steps back. */
  verificationPending?: boolean
  canSubmit?: boolean
  /** Money is on its way: the elements are inert until the attempt resolves. */
  locked?: boolean
  /** Changes whenever the host switches theme, so the mounted Elements
   *  re-read their appearance in place instead of keeping the colors
   *  resolved at creation. */
  themeKey?: string
  /** The full-page checkout titles the column itself, so the form drops its
   *  heading and subtitle and sets the address label in the body style. */
  pageLayout?: boolean
  /** A one-time payment the card is never saved for, instead of a renewing subscription. */
  payOnce?: boolean
  /** Paying once also saves the card for off-session charges. */
  savesCardOffSession?: boolean
  addressOnly?: boolean
}>()

const emit = defineEmits<{
  /** `paymentMethodType` is the token's method (`card`, `alipay`, …), so the host knows a redirect is coming. */
  confirm: [confirmationToken: string, paymentMethodType: string]
  submittingChange: [submitting: boolean]
  billingAddressChange: [
    address: StripeAddressElementChangeEvent['value']['address'] | undefined
  ]
  phase: [phase: StripePaymentPhase]
}>()

let isUnmounted = false
let hiddenPaymentFailure:
  | Extract<StripePaymentPhase, { phase: 'payment_element_failed' }>
  | undefined

function reportPhase(phase: StripePaymentPhase): void {
  // A callback or awaited continuation can fire after unmount; the host's
  // journey may then belong to a later checkout, so never report for it.
  if (isUnmounted) return
  if (
    addressOnly &&
    phase.phase === 'payment_element_failed' &&
    phase.element === 'payment' &&
    phase.element_phase !== 'init'
  ) {
    hiddenPaymentFailure = phase
    return
  }
  emit('phase', phase)
}

const paymentElementTarget = ref<HTMLDivElement>()
const addressElementTarget = ref<HTMLDivElement>()
const stripeElements = ref<StripeElements>()
const configurationError = ref('')
const submitError = ref('')
const isSubmitting = ref(false)
const selectedMethodType = ref('')
let stripe: Stripe | null = null
let paymentElement: StripePaymentElement | undefined
let addressElement: StripeAddressElement | undefined

const review = ref<{
  address: NonNullable<SubscriptionPreview['billing_address_prefill']>
  copy: NonNullable<StripePaymentCopy['addressReview']>
}>()

function editAddress() {
  if (!review.value) return
  review.value = undefined
  emit('billingAddressChange', undefined)
}

watch(
  () => addressOnly,
  (saved) => {
    if (saved) return
    editAddress()
    if (hiddenPaymentFailure) {
      reportPhase(hiddenPaymentFailure)
      hiddenPaymentFailure = undefined
    }
  }
)

const submitDisabled = computed(
  () =>
    addressOnly || !stripeElements.value || !canSubmit || verificationPending
)

const submitBlocked = computed(
  () => submitDisabled.value || isSubmitting.value || isLoading
)

function failElementInit(): void {
  configurationError.value = copy.unavailable
  reportPhase({
    phase: 'payment_element_failed',
    element: 'payment',
    element_phase: 'init'
  })
}

function failSubmit(submitPhase: StripeSubmitPhase, error?: StripeError): void {
  submitError.value = error?.message ?? copy.genericError
  reportPhase({
    phase: 'payment_submit_failed',
    submit_phase: submitPhase,
    ...(error?.code && { error_code: error.code })
  })
}

function mountPaymentElement(
  elements: StripeElements,
  target: HTMLDivElement
): void {
  paymentElement = elements.create('payment', {
    layout: {
      type: 'accordion',
      defaultCollapsed: false,
      radios: 'always',
      spacedAccordionItems: true
    },
    // The Address Element below is the single source of billing address.
    // Left at the default, card would also render its own country/postal
    // inputs, and a customer who filled the two differently would send the
    // issuer an address that contradicts the one we collected for AVS.
    fields: { billingDetails: { address: 'never' } },
    ...(payOnce ? { wallets: { link: 'never' as const } } : {}),
    // The host's terms note carries the recurring-charge authorization;
    // Stripe's card mandate text would say it twice.
    terms: { card: 'never' }
  })
  paymentElement.mount(target)
  paymentElement.on('ready', () => {
    if (hiddenPaymentFailure?.element_phase === 'mount')
      hiddenPaymentFailure = undefined
    reportPhase({ phase: 'payment_element_ready', element: 'payment' })
  })
  paymentElement.on('loaderror', (event) => {
    reportPhase({
      phase: 'payment_element_failed',
      element: 'payment',
      element_phase: 'mount',
      ...(event.error?.code && { error_code: event.error.code })
    })
  })
  // Method-specific notes (e.g. the Alipay auto-renewal disclosure) key off
  // whichever payment method the user has selected inside the element.
  paymentElement.on('change', (event) => {
    selectedMethodType.value = event.value?.type ?? ''
  })
}

/**
 * A full billing address feeds AVS to the issuer and Radar. In billing mode
 * every field is required, and because the address shares the Payment
 * Element's group, createConfirmationToken folds it into the token's
 * billing_details.
 */
function mountAddressElement(
  elements: StripeElements,
  target: HTMLDivElement
): void {
  const field = elements.create('address', {
    mode: 'billing',
    ...(initialAddress ? { defaultValues: { address: initialAddress } } : {})
  })
  addressElement = field
  let changed = false
  const current = () => !isUnmounted && field === addressElement && !changed
  async function readPrefill() {
    if (!initialAddress || !current()) return
    try {
      const { complete, value } = await field.getValue()
      if (current() && complete) emit('billingAddressChange', value.address)
    } catch {
      if (current())
        reportPhase({
          phase: 'payment_element_failed',
          element: 'address',
          element_phase: 'mount'
        })
    }
  }
  field.on('change', ({ complete, value }) => {
    changed = true
    if (!isUnmounted)
      emit('billingAddressChange', complete ? value.address : undefined)
  })
  field.on('ready', () => {
    reportPhase({ phase: 'payment_element_ready', element: 'address' })
    void readPrefill()
  })
  field.on('loaderror', (event) => {
    changed = true
    reportPhase({
      phase: 'payment_element_failed',
      element: 'address',
      element_phase: 'mount',
      ...(event.error?.code && { error_code: event.error.code })
    })
  })
  field.mount(target)
}

function intentOptions() {
  return payOnce
    ? {
        mode: 'payment' as const,
        paymentMethodTypes: ['card'],
        ...(savesCardOffSession
          ? { setupFutureUsage: 'off_session' as const }
          : {})
      }
    : {
        mode: 'subscription' as const,
        setupFutureUsage: 'off_session' as const,
        paymentMethodConfiguration: paymentMethodConfigurationId
      }
}

function canReviewAddress(
  address: NonNullable<SubscriptionPreview['billing_address_prefill']>
) {
  const country = address.country.trim().toUpperCase()
  if (!address.line1.trim() || !/^[A-Z]{2}$/.test(country)) return false
  const postalCode = address.postal_code?.trim()
  if (!address.city?.trim() || !postalCode) return false
  if (['US', 'CA', 'AU'].includes(country) && !address.state?.trim())
    return false
  return country !== 'US' || /^\d{5}(-\d{4})?$/.test(postalCode)
}

let initialAddress: SubscriptionPreview['billing_address_prefill']

onBeforeMount(() => {
  initialAddress = billingAddressPrefill
  if (
    addressOnly &&
    initialAddress &&
    copy.addressReview &&
    canReviewAddress(initialAddress)
  )
    review.value = { address: initialAddress, copy: copy.addressReview }
})

onMounted(async () => {
  if (!publishableKey || !paymentMethodConfigurationId) {
    failElementInit()
    return
  }
  try {
    stripe = await loadStripe(publishableKey)
  } catch {
    failElementInit()
    return
  }
  if (!stripe || !paymentElementTarget.value || isUnmounted) {
    failElementInit()
    return
  }
  try {
    stripeElements.value = stripe.elements({
      ...intentOptions(),
      amount: amountCents,
      currency: currency.toLowerCase(),
      appearance: resolveAppearance(paymentElementTarget.value)
    })
  } catch {
    failElementInit()
    return
  }
  mountPaymentElement(stripeElements.value, paymentElementTarget.value)
})

watch(
  [stripeElements, addressElementTarget],
  ([elements, target]) => {
    if (elements && target && !addressElement)
      mountAddressElement(elements, target)
  },
  { flush: 'post' }
)

watch(
  [() => amountCents, () => currency],
  async ([amount, nextCurrency], _, onCleanup) => {
    if (!stripeElements.value) return
    let current = true
    onCleanup(() => {
      current = false
    })
    try {
      await stripeElements.value.update({
        amount,
        currency: nextCurrency.toLowerCase()
      })
      if (current && hiddenPaymentFailure?.element_phase === 'update')
        hiddenPaymentFailure = undefined
    } catch {
      if (!current || isUnmounted) return
      if (!addressOnly) configurationError.value = copy.genericError
      reportPhase({
        phase: 'payment_element_failed',
        element: 'payment',
        element_phase: 'update'
      })
    }
  }
)

watch(
  () => savesCardOffSession,
  (saves) => {
    if (!payOnce || !stripeElements.value) return
    stripeElements.value
      .update({ setupFutureUsage: saves ? 'off_session' : null })
      .catch(() => {
        reportPhase({
          phase: 'payment_element_failed',
          element: 'payment',
          element_phase: 'update'
        })
      })
  }
)

watch(
  () => themeKey,
  () => {
    if (!stripeElements.value || !paymentElementTarget.value) return
    stripeElements.value
      .update({ appearance: resolveAppearance(paymentElementTarget.value) })
      .catch(() => {
        reportPhase({
          phase: 'payment_element_failed',
          element: 'payment',
          element_phase: 'update'
        })
      })
  },
  { flush: 'post' }
)

onBeforeUnmount(() => {
  isUnmounted = true
  paymentElement?.destroy()
  addressElement?.destroy()
})

interface MintedToken {
  readonly id: string
  readonly paymentMethodType: string
}

async function mintConfirmationToken(
  elements: StripeElements,
  client: Stripe
): Promise<MintedToken | undefined> {
  // Validation boundary: submit() normally resolves with an error field, but
  // an unexpected rejection here is still a pre-token validation failure.
  let submitResult
  try {
    submitResult = await elements.submit()
  } catch {
    failSubmit('validation')
    return undefined
  }
  if (submitResult.error) {
    failSubmit('validation', submitResult.error)
    return undefined
  }
  const result = await client.createConfirmationToken({ elements })
  if (result.error) {
    failSubmit('token_creation', result.error)
    return undefined
  }
  return {
    id: result.confirmationToken.id,
    paymentMethodType: result.confirmationToken.payment_method_preview.type
  }
}

function canConfirmQuote(id: string | undefined, version: number | undefined) {
  return !isUnmounted && id === quoteId && version === quoteVersion && canSubmit
}

async function submit() {
  if (submitBlocked.value || !stripeElements.value || !stripe) return
  const submittedQuote = quoteId
  const submittedVersion = quoteVersion
  isSubmitting.value = true
  emit('submittingChange', true)
  submitError.value = ''
  reportPhase({ phase: 'payment_submit_attempted' })
  try {
    const confirmationToken = await mintConfirmationToken(
      stripeElements.value,
      stripe
    )
    if (confirmationToken && canConfirmQuote(submittedQuote, submittedVersion))
      emit('confirm', confirmationToken.id, confirmationToken.paymentMethodType)
  } catch {
    failSubmit('token_creation')
  } finally {
    isSubmitting.value = false
    if (!isUnmounted) emit('submittingChange', false)
  }
}

/**
 * Stripe takes appearance as concrete values, so every token is resolved
 * against the form's own theme root, where the host's theme class applies.
 */
function resolveAppearance(themeRoot: HTMLElement): Appearance {
  const resolveThemeColor = (variable: string) =>
    resolveColorIn(themeRoot, variable)
  return {
    variables: {
      // Selection (radio, selected label, accordion highlight) uses the
      // theme-aware foreground rather than brand blue.
      colorPrimary: resolveThemeColor('--foreground'),
      colorBackground: resolveThemeColor('--background'),
      colorText: resolveThemeColor('--foreground'),
      colorTextSecondary: resolveThemeColor('--muted-foreground'),
      colorDanger: resolveThemeColor('--destructive'),
      // Same token as the pricing table's "Save 20%" pill, so all
      // deal/discount badges share one accent.
      colorSuccess: resolveThemeColor('--primary'),
      fontFamily: getComputedStyle(themeRoot).fontFamily,
      borderRadius: '10px',
      spacingUnit: '5px'
    },
    rules: {
      '.AccordionItem': {
        backgroundColor: resolveThemeColor('--background'),
        // Transparent (not none) so rows keep their size when the
        // selected item paints its outline.
        border: '1px solid transparent',
        boxShadow: 'none'
      },
      '.AccordionItem--selected': {
        borderColor: resolveThemeColor('--foreground')
      },
      '.Input': {
        backgroundColor: resolveThemeColor('--input'),
        borderColor: resolveThemeColor('--border'),
        boxShadow: 'none'
      },
      '.Input:focus': {
        borderColor: resolveThemeColor('--primary'),
        boxShadow: `0 0 0 1px ${resolveThemeColor('--primary')}`
      },
      '.Label': {
        fontWeight: '500'
      }
    }
  }
}

function resolveColorIn(themeRoot: HTMLElement, variable: string) {
  const probe = document.createElement('span')
  probe.style.color = `var(${variable})`
  themeRoot.append(probe)
  const color = getComputedStyle(probe).color
  probe.remove()
  return color
}
</script>
