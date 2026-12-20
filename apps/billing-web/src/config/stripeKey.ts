import { ref } from 'vue'
import type { Ref } from 'vue'

import { resolveStripePublishableKey } from '@comfyorg/account-core/firebase'

import { CLOUD_BASE_URL, STRIPE_PUBLISHABLE_KEY } from '@/config/env'

const CONFIG_FETCH_TIMEOUT_MS = 4000

const stripeKeyRef: Ref<string | undefined> = ref(STRIPE_PUBLISHABLE_KEY)
let started = false
let resolution: Promise<void> | undefined

function ensureStarted(): void {
  if (started) return
  started = true
  resolution = resolveStripePublishableKey({
    cloudBaseUrl: CLOUD_BASE_URL,
    timeoutMs: CONFIG_FETCH_TIMEOUT_MS,
  }).then((serverKey) => {
    if (serverKey) stripeKeyRef.value = serverKey
    else started = false
  })
}

export function useBillingWebStripeKey(): Ref<string | undefined> {
  ensureStarted()
  return stripeKeyRef
}

export function billingWebStripeKey(): string | undefined {
  ensureStarted()
  return stripeKeyRef.value
}

export async function awaitBillingWebStripeKey(): Promise<string | undefined> {
  ensureStarted()
  if (stripeKeyRef.value === undefined) await resolution
  return stripeKeyRef.value
}
