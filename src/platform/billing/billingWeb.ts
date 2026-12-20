import type { HostedBillingDestination } from '@comfyorg/account-core/billing'

import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]'])

export type { HostedBillingDestination }

export function normalizeHostedBillingDestination(
  value: unknown,
): HostedBillingDestination {
  return value === 'billing_web' ? 'billing_web' : 'stripe'
}

function validateBillingWebUrl(value: string): URL | null {
  try {
    const url = new URL(value)
    if (url.username || url.password) return null
    if (url.protocol === 'https:') return url

    if (
      import.meta.env.DEV &&
      url.protocol === 'http:' &&
      LOCAL_HOSTNAMES.has(url.hostname)
    ) {
      return url
    }
  } catch {
    return null
  }

  return null
}

export function getBillingWebUrl(): URL | null {
  const fromServer = useRemoteConfigStore().config.billing_web_url
  if (typeof fromServer === 'string' && fromServer !== '') {
    return validateBillingWebUrl(fromServer)
  }

  const fromEnv = import.meta.env.VITE_BILLING_WEB_URL
  return fromEnv ? validateBillingWebUrl(fromEnv) : null
}
