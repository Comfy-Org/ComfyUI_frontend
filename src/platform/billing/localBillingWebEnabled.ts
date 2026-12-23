import { readonly, ref } from 'vue'

import { canDesktopHostIssueBillingHandoff } from '@/platform/auth/desktopHost/desktopHostSession'
import { isCloud, isDesktop } from '@/platform/distribution/types'

const enabled = ref(false)
const cloudBillingNewUx = ref(false)
const cloudAutoTopUpAtCheckout = ref(false)

export function localSurface(): 'desktop' | 'local_web' {
  return isDesktop || window.__comfyDesktop2 !== undefined
    ? 'desktop'
    : 'local_web'
}

export const localBillingWebEnabled = readonly(enabled)

export function setLocalBillingWebEnabled(value: boolean): void {
  enabled.value = value
}

export function setLocalBillingNewUxEnabled(value: boolean): void {
  cloudBillingNewUx.value = value
}

export function setLocalAutoTopUpAtCheckoutEnabled(value: boolean): void {
  cloudAutoTopUpAtCheckout.value = value
}

export function opensLocalBillingHandoff(): boolean {
  if (isCloud || !enabled.value) return false
  return localSurface() === 'local_web' || canDesktopHostIssueBillingHandoff()
}

export function showsCloudBillingNewUxOnLocal(): boolean {
  return opensLocalBillingHandoff() && cloudBillingNewUx.value
}

export function offersAutoTopUpAtLocalCheckout(): boolean {
  return (
    localSurface() === 'local_web' &&
    opensLocalBillingHandoff() &&
    cloudAutoTopUpAtCheckout.value
  )
}
