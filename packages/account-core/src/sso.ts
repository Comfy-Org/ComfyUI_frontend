import type { SsoDiscoverResponse } from '@comfyorg/ingest-types'
import {
  zDiscoverSsoBody,
  zDiscoverSsoResponse,
  zErrorResponse
} from '@comfyorg/ingest-types/zod'

import { timedSignal } from './core/requestTimeout'
import { safeInternalPath } from './redirect'

export {
  isAccountOutsideOrganizationRefusal,
  isSsoRequiredRefusal,
  ssoRequiredOrganizationId
} from './core/ssoRequired'

const SSO_DISCOVER_PATH = '/api/auth/sso/discover'
const SSO_START_PATH = '/api/auth/sso/start'
const DEFAULT_DISCOVER_TIMEOUT_MS = 5000

export type SsoDiscovery =
  | {
      readonly kind: 'sso'
      readonly required: boolean
      readonly organizationName?: string
    }
  | { readonly kind: 'not-sso' }
  | { readonly kind: 'invalid-email' }
  | { readonly kind: 'unavailable' }

export interface DiscoverSsoOptions {
  readonly fetchImpl: typeof fetch
  readonly signal?: AbortSignal
  readonly baseUrl?: string
  readonly timeoutMs?: number
}

function fromResponse(body: SsoDiscoverResponse): SsoDiscovery {
  if (!body.sso) return { kind: 'not-sso' }
  const required = body.required ?? true
  return body.organization_name === undefined
    ? { kind: 'sso', required }
    : { kind: 'sso', required, organizationName: body.organization_name }
}

export type SsoSignInVia = 'sso-entry' | 'email-sign-in'

export function sendsToSso(
  discovery: SsoDiscovery,
  via: SsoSignInVia
): boolean {
  if (discovery.kind !== 'sso') return false
  return via === 'sso-entry' || discovery.required
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return undefined
  }
}

function classify(status: number, body: unknown): SsoDiscovery {
  if (status === 200) {
    const parsed = zDiscoverSsoResponse.safeParse(body)
    return parsed.success ? fromResponse(parsed.data) : { kind: 'unavailable' }
  }
  const error = zErrorResponse.safeParse(body)
  return status === 400 && error.success && error.data.code === 'INVALID_EMAIL'
    ? { kind: 'invalid-email' }
    : { kind: 'unavailable' }
}

export async function discoverSso(
  email: string,
  options: DiscoverSsoOptions
): Promise<SsoDiscovery> {
  const request = zDiscoverSsoBody.safeParse({ email: email.trim() })
  if (!request.success || request.data.email === '') {
    return { kind: 'invalid-email' }
  }
  const { signal, release } = timedSignal(
    options.signal,
    options.timeoutMs ?? DEFAULT_DISCOVER_TIMEOUT_MS
  )
  try {
    const response = await options.fetchImpl(
      `${options.baseUrl ?? ''}${SSO_DISCOVER_PATH}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request.data),
        signal
      }
    )
    return classify(response.status, await readJson(response))
  } catch {
    return { kind: 'unavailable' }
  } finally {
    release()
  }
}

function isApiRoute(url: URL): boolean {
  const pathname = url.pathname.toLowerCase()
  return pathname === '/api' || pathname.startsWith('/api/')
}

function absoluteUrl(raw: string): URL | null {
  try {
    return new URL(raw)
  } catch {
    return null
  }
}

function ssoReturnTo(
  raw: string,
  origin: string,
  appOrigin: string | undefined
): string {
  const url = appOrigin === undefined ? null : absoluteUrl(raw)
  if (url && url.origin === appOrigin) return isApiRoute(url) ? '/' : url.href
  const path = safeInternalPath(raw, origin, '/')
  return isApiRoute(new URL(path, origin)) ? '/' : path
}

type SsoStartTarget =
  | { readonly email: string; readonly organizationId?: string }
  | { readonly email?: string; readonly organizationId: string }

export function ssoStartUrl(
  options: SsoStartTarget & {
    readonly returnTo: string
    readonly origin: string
    readonly appOrigin?: string
  }
): string {
  const url = new URL(SSO_START_PATH, options.origin)
  if (options.email !== undefined) {
    url.searchParams.set('email', options.email.trim())
  }
  if (options.organizationId !== undefined) {
    url.searchParams.set('organization', options.organizationId)
  }
  url.searchParams.set(
    'return_to',
    ssoReturnTo(options.returnTo, options.origin, options.appOrigin)
  )
  return url.toString()
}

const SSO_ERROR_CODES = [
  'INTERNAL_ERROR',
  'RATE_LIMITED',
  'SESSION_CREATION_FAILED',
  'SSO_ACCOUNT_CONFLICT',
  'SSO_ACCOUNT_DELETED',
  'SSO_CONFIRM_EXPIRED',
  'SSO_EMAIL_DOMAIN_NOT_ALLOWED',
  'SSO_EXCHANGE_FAILED',
  'SSO_IDP_ERROR',
  'SSO_INVALID_STATE',
  'SSO_LINK_CHECK_FAILED',
  'SSO_NOT_CONFIGURED',
  'SSO_ORG_DISABLED',
  'SSO_ORG_MISMATCH',
  'SSO_ORG_NOT_ATTACHED',
  'SSO_SEAT_LIMIT_REACHED',
  'SSO_SIGN_IN_FAILED',
  'SSO_UNAVAILABLE',
  'SSO_USER_SUSPENDED'
] as const

export type SsoErrorCode = (typeof SSO_ERROR_CODES)[number]

const KNOWN_SSO_ERRORS: ReadonlySet<string> = new Set(SSO_ERROR_CODES)

function isSsoErrorCode(value: string): value is SsoErrorCode {
  return KNOWN_SSO_ERRORS.has(value)
}

export function readSsoError(value: unknown): SsoErrorCode | undefined {
  const raw = Array.isArray(value) ? value[0] : value
  if (typeof raw !== 'string' || raw === '') return undefined
  return isSsoErrorCode(raw) ? raw : 'SSO_SIGN_IN_FAILED'
}
