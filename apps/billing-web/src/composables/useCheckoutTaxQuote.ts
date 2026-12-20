import type { StripeAddressElementChangeEvent } from '@stripe/stripe-js'
import { tryOnScopeDispose, useDebounceFn } from '@vueuse/core'
import { computed, shallowRef, watch } from 'vue'

import type {
  PreviewSubscribeInput,
  PreviewSubscribeResult,
  SubscriptionPreview,
} from '@comfyorg/account-core/billing'
import { usePreviewSubscribe } from '@comfyorg/account-ui/billing'
import type { BillingAddress } from '@comfyorg/ingest-types'

import { promoRejectionOf } from '@/checkout/promoEntry'
import { requiresSubscriptionTax } from '@/checkout/subscriptionTax'

type StripeBillingAddress = StripeAddressElementChangeEvent['value']['address']
type AddressQuote =
  | { kind: 'empty'; address?: undefined }
  | { kind: 'changed' | 'failed' | 'rated'; address: BillingAddress }

function quoteAddress(value: StripeBillingAddress): BillingAddress {
  return {
    line1: value.line1,
    ...(value.line2 ? { line2: value.line2 } : {}),
    city: value.city,
    state: value.state,
    postal_code: value.postal_code,
    country: value.country,
  }
}

function hasConfirmedTax(price: SubscriptionPreview) {
  return (
    price.tax_cents !== undefined &&
    Boolean(price.quote_id?.trim()) &&
    (price.quote_version ?? 0) > 0
  )
}

export function useCheckoutTaxQuote(scope: () => string) {
  const subscription = usePreviewSubscribe()
  const accepted = shallowRef<SubscriptionPreview>()
  const preview = computed(() => accepted.value ?? subscription.preview.value)
  const state = shallowRef<AddressQuote>({ kind: 'empty' })
  const address = computed(() => state.value.address)
  const requiresAddress = computed(() => requiresSubscriptionTax(preview.value))
  const ready = computed(
    () =>
      !requiresAddress.value ||
      (state.value.kind === 'rated' && !subscription.loading.value),
  )
  const failed = computed(() => state.value.kind === 'failed')
  const schedule = useDebounceFn((refresh: () => void) => refresh(), 250)
  let generation = 0

  function quote(
    input: PreviewSubscribeInput,
    intent?: 'promotion',
  ): Promise<PreviewSubscribeResult> {
    const mine = ++generation
    if (!requiresAddress.value) return subscription.quote(input)
    accepted.value = preview.value
    return quoteAddressInput(input, mine, intent)
  }

  function acceptPrice(
    price: SubscriptionPreview,
    requested: BillingAddress | undefined,
  ): PreviewSubscribeResult {
    if (!requiresSubscriptionTax(price)) {
      schedule.cancel()
      state.value = { kind: 'empty' }
      accepted.value = undefined
    } else {
      if (price.allowed && requested) {
        if (!hasConfirmedTax(price)) {
          state.value = { kind: 'failed', address: requested }
          return { status: 'error', code: 'REQUEST_FAILED' }
        }
        state.value = { kind: 'rated', address: requested }
      }
      accepted.value = price
    }
    return { status: 'ok', value: price }
  }

  async function quoteAddressInput(
    input: PreviewSubscribeInput,
    mine: number,
    intent?: 'promotion',
  ): Promise<PreviewSubscribeResult> {
    const requested = address.value
    const result = await subscription.quote({
      ...input,
      ...(requested === undefined ? {} : { billingAddress: requested }),
    })
    if (mine !== generation) return { status: 'error', code: 'SUPERSEDED' }
    if (requested !== address.value) {
      if (intent === 'promotion') return quoteAddressInput(input, mine, intent)
      return { status: 'error', code: 'SUPERSEDED' }
    }
    if (result.status === 'error') {
      if (result.code === 'SUPERSEDED') reset()
      else if (requested && promoRejectionOf(result) !== 'invalid')
        state.value = { kind: 'failed', address: requested }
      return result
    }
    return acceptPrice(result.value, requested)
  }

  function change(
    value: StripeBillingAddress | undefined,
    refresh: () => void,
  ) {
    if (!requiresAddress.value) return
    const next = value && quoteAddress(value)
    if (JSON.stringify(next) === JSON.stringify(address.value)) return
    state.value = next ? { kind: 'changed', address: next } : { kind: 'empty' }
    if (next) void schedule(refresh)
    else schedule.cancel()
  }

  function reset() {
    generation++
    schedule.cancel()
    state.value = { kind: 'empty' }
    accepted.value = undefined
    subscription.reset()
  }
  watch(scope, reset, { flush: 'sync' })
  tryOnScopeDispose(reset)
  return {
    preview,
    quote,
    ready,
    failed,
    address,
    requiresAddress,
    change,
    reset,
    loading: subscription.loading,
    failure: subscription.failure,
  }
}
