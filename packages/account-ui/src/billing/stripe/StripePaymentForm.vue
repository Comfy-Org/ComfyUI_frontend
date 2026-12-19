<template>
  <form class="flex min-h-0 flex-col gap-6 xl:flex-1" @submit.prevent="submit">
    <div v-if="!pageLayout" class="flex items-start justify-between gap-4">
      <div>
        <h3 :id="headingId" class="m-0 text-base font-semibold text-foreground">
          {{ copy.paymentMethod }}
        </h3>
        <p class="m-0 mt-1 max-w-md text-sm text-muted-foreground">
          {{ copy.methodChoice }}
        </p>
      </div>
    </div>
    <div
      v-if="configurationError"
      class="rounded-lg border border-destructive bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      {{ configurationError }}
    </div>
    <div
      role="group"
      :aria-labelledby="pageLayout ? undefined : headingId"
      :aria-label="pageLayout ? copy.paymentMethod : undefined"
      :inert="locked"
      class="flex flex-col gap-6 xl:min-h-0 xl:flex-1 xl:overflow-x-hidden xl:overflow-y-auto xl:pr-1"
    >
      <div ref="paymentElementTarget" />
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
        <div ref="addressElementTarget" />
      </div>
      <div
        v-if="selectedMethodType === 'alipay'"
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
      name="submit"
      :disabled="submitDisabled"
      :loading="isLoading || isSubmitting"
      :verification-pending="verificationPending"
    />
  </form>
</template>

<script setup lang="ts">
import type {
  Appearance,
  Stripe,
  StripeAddressElement,
  StripeElements,
  StripeError,
  StripePaymentElement
} from '@stripe/stripe-js'
import { loadStripe } from '@stripe/stripe-js/pure'
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'

import { cn } from '@comfyorg/tailwind-utils'

import type {
  StripePaymentCopy,
  StripePaymentPhase,
  StripeSubmitPhase
} from './stripePaymentPhase'

const {
  publishableKey,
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
  savesCardOffSession = false
} = defineProps<{
  publishableKey: string
  amountCents: number
  currency: string
  copy: StripePaymentCopy
  paymentMethodConfigurationId?: string
  isLoading?: boolean
  verificationPending?: boolean
  canSubmit?: boolean
  locked?: boolean
  themeKey?: string
  pageLayout?: boolean
  payOnce?: boolean
  savesCardOffSession?: boolean
}>()

const emit = defineEmits<{
  confirm: [confirmationToken: string, paymentMethodType: string]
  submittingChange: [submitting: boolean]
  phase: [phase: StripePaymentPhase]
}>()

const headingId = useId()

let isUnmounted = false

function reportPhase(phase: StripePaymentPhase): void {
  if (isUnmounted) return
  emit('phase', phase)
}

const paymentElementTarget = ref<HTMLDivElement>()
const addressElementTarget = ref<HTMLDivElement>()
const stripeElements = ref<StripeElements>()
const configurationError = ref('')
const isSubmitting = ref(false)
const selectedMethodType = ref('')
let stripe: Stripe | null = null
let paymentElement: StripePaymentElement | undefined
let addressElement: StripeAddressElement | undefined

const submitDisabled = computed(
  () => !stripeElements.value || !canSubmit || verificationPending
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
  configurationError.value = error?.message ?? copy.genericError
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
    fields: { billingDetails: { address: 'never' } },
    ...(payOnce ? { wallets: { link: 'never' as const } } : {}),
    terms: { card: 'never' }
  })
  paymentElement.mount(target)
  paymentElement.on('ready', () => {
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
  paymentElement.on('change', (event) => {
    selectedMethodType.value = event.value?.type ?? ''
  })
}

function mountAddressElement(
  elements: StripeElements,
  target: HTMLDivElement
): void {
  addressElement = elements.create('address', { mode: 'billing' })
  addressElement.mount(target)
  addressElement.on('ready', () => {
    reportPhase({ phase: 'payment_element_ready', element: 'address' })
  })
  addressElement.on('loaderror', (event) => {
    reportPhase({
      phase: 'payment_element_failed',
      element: 'address',
      element_phase: 'mount',
      ...(event.error?.code && { error_code: event.error.code })
    })
  })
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
  if (addressElementTarget.value) {
    mountAddressElement(stripeElements.value, addressElementTarget.value)
  }
})

watch([() => amountCents, () => currency], ([amount, nextCurrency]) => {
  if (!stripeElements.value) return

  stripeElements.value
    .update({ amount, currency: nextCurrency.toLowerCase() })
    .catch(() => {
      if (isUnmounted) return
      configurationError.value = copy.genericError
      reportPhase({
        phase: 'payment_element_failed',
        element: 'payment',
        element_phase: 'update'
      })
    })
})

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

async function submit() {
  if (submitBlocked.value || !stripeElements.value || !stripe) return
  isSubmitting.value = true
  emit('submittingChange', true)
  configurationError.value = ''
  reportPhase({ phase: 'payment_submit_attempted' })
  try {
    const confirmationToken = await mintConfirmationToken(
      stripeElements.value,
      stripe
    )
    if (confirmationToken && !isUnmounted)
      emit('confirm', confirmationToken.id, confirmationToken.paymentMethodType)
  } catch {
    failSubmit('token_creation')
  } finally {
    isSubmitting.value = false
    if (!isUnmounted) emit('submittingChange', false)
  }
}

const TRANSPARENT_BORDER_RESERVING_SELECTED_OUTLINE = '1px solid transparent'

function resolveAppearance(themeRoot: HTMLElement): Appearance {
  const resolveThemeColor = (variable: string) =>
    resolveColorIn(themeRoot, variable)
  return {
    variables: {
      colorPrimary: resolveThemeColor('--foreground'),
      colorBackground: resolveThemeColor('--background'),
      colorText: resolveThemeColor('--foreground'),
      colorTextSecondary: resolveThemeColor('--muted-foreground'),
      colorDanger: resolveThemeColor('--destructive'),
      colorSuccess: resolveThemeColor('--primary'),
      fontFamily: getComputedStyle(themeRoot).fontFamily,
      borderRadius: '10px',
      spacingUnit: '5px'
    },
    rules: {
      '.AccordionItem': {
        backgroundColor: resolveThemeColor('--background'),
        border: TRANSPARENT_BORDER_RESERVING_SELECTED_OUTLINE,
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
