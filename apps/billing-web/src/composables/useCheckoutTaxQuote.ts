import type { StripeAddressElementChangeEvent } from '@stripe/stripe-js'
import { tryOnScopeDispose, useDebounceFn } from '@vueuse/core'
import { computed, shallowRef, watch } from 'vue'

import type { PreviewSubscribeInput } from '@comfyorg/account-core/billing'
import { usePreviewSubscribe } from '@comfyorg/account-ui/billing'
import type { BillingAddress } from '@comfyorg/ingest-types'

type StripeBillingAddress = StripeAddressElementChangeEvent['value']['address']
type QuoteInput = () => PreviewSubscribeInput | undefined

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
  const ready = computed(() => {
    const preview = subscription.preview.value
    return (
      !preview?.automatic_tax ||
      (address.value !== undefined &&
        address.value === quotedAddress.value &&
        preview.tax_cents !== undefined &&
        !subscription.loading.value)
    )
  })

  async function quote(input: PreviewSubscribeInput) {
    const billingAddress = address.value
    const mine = ++generation
    failed.value = false
    const result = await subscription.quote({
      ...input,
      ...(billingAddress === undefined ? {} : { billingAddress })
    })
    if (mine === generation && billingAddress === address.value) {
      quotedAddress.value = result.status === 'ok' ? billingAddress : undefined
      failed.value =
        billingAddress !== undefined &&
        result.status === 'error' &&
        result.code !== 'SUPERSEDED'
    }
    return result
  }

  async function retry(readInput: QuoteInput) {
    if (disposed) return
    const input = readInput()
    if (input !== undefined) await quote(input)
  }

  const scheduleQuote = useDebounceFn(retry, 250)

  function change(value: StripeBillingAddress | undefined, input: QuoteInput) {
    if (!subscription.preview.value?.automatic_tax) return
    const next = value === undefined ? undefined : quoteAddress(value)
    if (JSON.stringify(address.value) === JSON.stringify(next)) return
    address.value = next
    failed.value = false
    void scheduleQuote(input)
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

  return { preview: subscription.preview, quote, ready, failed, retry, change }
}
