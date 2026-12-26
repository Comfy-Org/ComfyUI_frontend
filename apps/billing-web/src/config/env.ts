import type { BillingEnvironment } from '@comfyorg/billing-contract'

import { SB122_BILLING_HOST, SB122_CLOUD_ORIGIN } from '@/config/billingPreview'

const BILLING_WEB_ENVS = ['production', 'staging', 'test'] as const

export type BillingWebEnv = (typeof BILLING_WEB_ENVS)[number]

const CLOUD_BASE_URLS: Record<BillingWebEnv, string> = {
  production: 'https://cloud.comfy.org',
  staging: 'https://stagingcloud.comfy.org',
  test: 'https://testcloud.comfy.org',
}

export function resolveBillingWebEnv(value: unknown): BillingWebEnv {
  return BILLING_WEB_ENVS.find((env) => env === value) ?? 'test'
}

const HOST_ENVS: Record<string, BillingWebEnv> = {
  'billing.comfy.org': 'production',
  'stagingbilling.comfy.org': 'staging',
  'testbilling.comfy.org': 'test',
}

/** Exact hostnames only: a suffix or substring match would let a lookalike domain claim production. */
export function resolveHostEnv(
  hostname: string | undefined,
): BillingWebEnv | undefined {
  return hostname === undefined ? undefined : HOST_ENVS[hostname]
}

/** Never throws: this module also loads under happy-dom and in plain Node, where `location` can be missing or unusable. */
export function currentHostname(): string | undefined {
  try {
    const { location } = globalThis as { location?: { hostname?: unknown } }
    return typeof location?.hostname === 'string'
      ? location.hostname
      : undefined
  } catch {
    return undefined
  }
}

export function resolveDeployedBillingWebEnv(
  explicitValue: unknown,
  hostname: string | undefined,
): BillingWebEnv {
  if (hostname === SB122_BILLING_HOST) return 'test'
  const explicit = BILLING_WEB_ENVS.find((env) => env === explicitValue)
  return (
    explicit ?? resolveHostEnv(hostname) ?? resolveBillingWebEnv(explicitValue)
  )
}

export function cloudBaseUrlFor(env: BillingWebEnv): string {
  return CLOUD_BASE_URLS[env]
}

const PLATFORM_BASE_URLS: Record<BillingWebEnv, string> = {
  production: 'https://platform.comfy.org',
  staging: 'https://stagingplatform.comfy.org',
  test: 'https://testplatform.comfy.org',
}

type EnvSource = Record<string, unknown>

function readString(source: EnvSource, name: string): string | undefined {
  const value = source[name]
  return typeof value === 'string' && value !== '' ? value : undefined
}

const hostname = currentHostname()
const sandbox = hostname === SB122_BILLING_HOST

export const BILLING_WEB_ENV: BillingEnvironment = resolveDeployedBillingWebEnv(
  readString(import.meta.env, 'VITE_BILLING_ENV'),
  hostname,
)

export const CLOUD_BASE_URL = sandbox
  ? SB122_CLOUD_ORIGIN
  : cloudBaseUrlFor(BILLING_WEB_ENV)
export const PLATFORM_BASE_URL = PLATFORM_BASE_URLS[BILLING_WEB_ENV]
export const STRIPE_PUBLISHABLE_KEY = sandbox
  ? undefined
  : readString(import.meta.env, 'VITE_STRIPE_PUBLISHABLE_KEY')

/** Password recovery stays a single flow, owned by the Cloud app's own page. */
export const CLOUD_FORGOT_PASSWORD_URL = `${CLOUD_BASE_URL}/cloud/forgot-password`
