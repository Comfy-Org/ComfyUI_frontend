import type { AuthHeader } from '@comfyorg/api-client/authTypes'
import { retryingSend } from '@comfyorg/api-client/fetchWithRetry'
import type { WebSessionSend } from '@comfyorg/api-client/webSessionFetch'
import type {
  GlobalSetting,
  GlobalSettingKey,
  GlobalSettingValue,
} from '@comfyorg/ingest-types'
import { zErrorResponse, zGlobalSetting } from '@comfyorg/ingest-types/zod'
import type { ReportErrorOptions } from '@comfyorg/telemetry/reportError'

import { getComfyApiBaseUrl } from '@/config/comfyApi'
import { sessionRevokedRefusal } from '@/platform/auth/session/sessionRevokedError'
import {
  fetchWithUnifiedRemint,
  shouldRemintCloudRequest,
} from '@/platform/auth/unified/remintRetry'
import { isCloud } from '@/platform/distribution/types'
import { accountDeletionRefusalMessage } from '@/platform/remote/ingest/ingestApiError'
import { api } from '@/scripts/api'

export class GlobalSettingsApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'GlobalSettingsApiError'
  }
}

/**
 * Keeps a rate-limited (429) global-setting read out of Sentry: the request
 * already retried, so it is cloud throttling, not a bug. Datadog still counts it.
 */
export function rateLimitedReadReporting(
  error: unknown,
): Pick<ReportErrorOptions, 'sentryMode'> {
  return error instanceof GlobalSettingsApiError && error.status === 429
    ? { sentryMode: 'never' }
    : {}
}

function globalSettingsUrl(key?: GlobalSettingKey): string {
  const path = `/global-settings${key ? `/${encodeURIComponent(key)}` : ''}`
  return isCloud ? api.apiURL(path) : `${getComfyApiBaseUrl()}/api${path}`
}

async function responseBody(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    throw new GlobalSettingsApiError(
      'Global setting returned invalid JSON',
      response.status,
    )
  }
}

async function refusalBodyOrUndefined(response: Response): Promise<unknown> {
  return response.json().catch(() => undefined)
}

function bodyMessage(body: unknown): unknown {
  return typeof body === 'object' && body !== null && 'message' in body
    ? body.message
    : undefined
}

/**
 * A deletion-pending 403 keeps the server's text so consent reporting can
 * recognize it (`isAccountScheduledForDeletion`) and keep it out of Sentry.
 */
function refusalError(status: number, body: unknown): Error {
  const message =
    accountDeletionRefusalMessage(status, bodyMessage(body)) ??
    `Global setting request failed: ${status}`
  return (
    sessionRevokedRefusal(message, status, body) ??
    new GlobalSettingsApiError(message, status)
  )
}

type GlobalSettingsAuth = AuthHeader | WebSessionSend

function sendGlobalSetting(
  url: string,
  init: RequestInit,
  auth: GlobalSettingsAuth,
  headers: Record<string, string> = {},
): Promise<Response> {
  // Refuse redirects while carrying the caller's credential. The Fetch standard
  // drops `Authorization` on a cross-origin redirect, but not a custom header,
  // and off cloud this credential is a non-expiring `X-API-KEY`, so following a
  // redirect would hand that key to wherever it points. The agent's own HTTP
  // path already refuses redirects with the same credential; this makes the
  // global-settings read and write agree with it. These endpoints answer JSON
  // and never redirect, so a redirect here is a failure worth surfacing.
  const request: RequestInit = { ...init, redirect: 'error' }
  if (typeof auth === 'function') {
    return retryingSend(auth)(url, { ...request, headers })
  }
  return shouldRemintCloudRequest().then((remint) =>
    fetchWithUnifiedRemint(
      url,
      { ...request, headers: { ...headers, ...auth } },
      remint,
    ),
  )
}

async function storedSetting(response: Response): Promise<GlobalSetting> {
  if (!response.ok) {
    throw refusalError(response.status, await refusalBodyOrUndefined(response))
  }
  const payload = zGlobalSetting.safeParse(await responseBody(response))
  if (!payload.success) {
    throw new GlobalSettingsApiError(
      'Global setting returned an invalid response',
      response.status,
    )
  }
  return payload.data
}

export async function getGlobalSetting(
  key: GlobalSettingKey,
  auth: GlobalSettingsAuth,
): Promise<GlobalSetting | undefined> {
  const response = await sendGlobalSetting(
    globalSettingsUrl(key),
    { cache: 'no-store' },
    auth,
  )
  if (response.status === 404) {
    const error = zErrorResponse.safeParse(await responseBody(response))
    if (error.success && error.data.code === 'NOT_FOUND') return undefined
  }
  return storedSetting(response)
}

export async function setGlobalSetting(
  setting: GlobalSettingValue,
  auth: GlobalSettingsAuth,
): Promise<GlobalSetting> {
  const response = await sendGlobalSetting(
    globalSettingsUrl(),
    { method: 'POST', body: JSON.stringify(setting) },
    auth,
    { 'Content-Type': 'application/json' },
  )
  return storedSetting(response)
}
