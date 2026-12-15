import type { StripeAddressElementChangeEvent } from '@stripe/stripe-js'
import { tryOnScopeDispose, useDebounceFn } from '@vueuse/core'
import { computed, shallowRef, watch } from 'vue'

import type {
  PreviewSubscribeInput,
  SubscriptionPreview
} from '@comfyorg/account-core/billing'
import { usePreviewSubscribe } from '@comfyorg/account-ui/billing'
import type { BillingAddress } from '@comfyorg/ingest-types'

import { promoRejectionOf } from '@/checkout/promoEntry'

type StripeBillingAddress = StripeAddressElementChangeEvent['value']['address']

export function needsTaxAddress(
  preview: SubscriptionPreview | undefined
): boolean {
  return (
    preview?.automatic_tax === true &&
    (preview.transition_type === 'new_subscription' ||
      Boolean(preview.payment_method_configuration_id))
  )
}

function quoteAddress(value: StripeBillingAddress): BillingAddress {
  return {
    line1: value.line1,
    ...(value.line2 ? { line2: value.line2 } : {}),
    city: value.city,
    state: value.state,
    postal_code: value.postal_code,
    country: value.country
  }
}

export function useCheckoutTaxQuote(scope: () => string) {
  const subscription = usePreviewSubscribe()
  const address = shallowRef<BillingAddress>()
  const quotedAddress = shallowRef<BillingAddress>()
  const failed = shallowRef(false)
  let generation = 0
  let disposed = false
  const requiresAddress = computed(() =>
    needsTaxAddress(subscription.preview.value)
  )
  const needsRefresh = computed(
    () =>
      requiresAddress.value &&
      address.value !== undefined &&
      (!ready.value || failed.value)
  )
  const ready = computed(
    () =>
      !requiresAddress.value ||
      (address.value !== undefined &&
        address.value === quotedAddress.value &&
        subscription.preview.value?.tax_cents !== undefined &&
        !subscription.loading.value)
  )

  async function quote(input: PreviewSubscribeInput) {
    const billingAddress = address.value
    const mine = ++generation
    failed.value = false
    const result = await subscription.quote({
      ...input,
      ...(billingAddress === undefined ? {} : { billingAddress })
    })
    if (mine === generation && billingAddress === address.value) {
      const promoRefused =
        result.status === 'error' && promoRejectionOf(result) === 'invalid'
      if (!promoRefused) {
        const incomplete =
          result.status === 'ok' &&
          needsTaxAddress(result.value) &&
          result.value.tax_cents === undefined
        quotedAddress.value =
          result.status === 'ok' && !incomplete ? billingAddress : undefined
        failed.value =
          billingAddress !== undefined &&
          (incomplete ||
            (result.status === 'error' && result.code !== 'SUPERSEDED'))
      }
    }
    return result
  }

  const scheduleQuote = useDebounceFn((refresh: () => void) => {
    if (!disposed) refresh()
  }, 250)

  function change(
    value: StripeBillingAddress | undefined,
    refresh: () => void
  ) {
    if (!requiresAddress.value) return
    const next = value === undefined ? undefined : quoteAddress(value)
    if (JSON.stringify(address.value) === JSON.stringify(next)) return
    address.value = next
    failed.value = false
    void scheduleQuote(refresh)
  }

  watch(
    scope,
    () => {
      address.value = undefined
      quotedAddress.value = undefined
      failed.value = false
      generation++
    },
    { flush: 'sync' }
  )
  tryOnScopeDispose(() => {
    disposed = true
    generation++
    subscription.reset()
  })

  return {
    preview: subscription.preview,
    quote,
    ready,
    failed,
    address: computed(() => address.value),
    requiresAddress,
    needsRefresh,
    change
  }
}
