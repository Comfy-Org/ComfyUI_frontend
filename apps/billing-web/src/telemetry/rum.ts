import type { RumEvent } from '@datadog/browser-rum'
// oxlint-disable-next-line no-restricted-imports
import { datadogRum } from '@datadog/browser-rum'

import type { DeployEnv } from '@comfyorg/shared-frontend-utils/telemetry'
import {
  COMFY_RUM_APPLICATION,
  COMFY_RUM_SESSION_PERSISTENCE,
  isRumErrorNoise,
  redactSensitiveText,
  REPORTED_ERROR_PREFIX,
  stripUrlQuery,
} from '@comfyorg/shared-frontend-utils/telemetry'

import type { BillingWebEnv } from '@/config/env'
import { resolveHostEnv } from '@/config/env'

export interface BillingWebRumOptions {
  readonly hostname: string | undefined
  readonly version: string
}

interface ScrubbableView {
  url: string
  referrer?: string
}

export type ScrubbableRumEvent =
  | {
      type: 'error'
      view: ScrubbableView
      error: {
        message: string
        stack?: string
        source?: string
        resource?: { url: string }
        causes?: readonly { message: string; stack?: string }[]
      }
    }
  | { type: 'resource'; view: ScrubbableView; resource: { url: string } }
  | {
      type: 'action'
      view: ScrubbableView
      action: { target?: { name: string } }
    }
  | {
      type: Exclude<RumEvent['type'], 'error' | 'resource' | 'action'>
      view: ScrubbableView
    }

export interface ReportBillingWebErrorOptions {
  readonly errorType: string
  readonly context?: Readonly<Record<string, string | number | boolean>>
}

const DEPLOY_ENV_BY_BILLING_WEB_ENV: Readonly<
  Record<BillingWebEnv, DeployEnv>
> = {
  production: 'prod-v2',
  staging: 'stg-v2',
  test: 'test-v2',
}

export function initBillingWebRum({
  hostname,
  version,
}: BillingWebRumOptions): void {
  const family = resolveHostEnv(hostname)
  if (!family || datadogRum.getInitConfiguration()) return

  datadogRum.init({
    ...COMFY_RUM_APPLICATION,
    service: 'comfy-billing-web',
    env: DEPLOY_ENV_BY_BILLING_WEB_ENV[family],
    version,
    beforeSend: billingWebRumBeforeSend,
    sessionSampleRate: 100,
    sessionReplaySampleRate: 0,
    sessionPersistence: COMFY_RUM_SESSION_PERSISTENCE,
  })
}

type ScrubbableError = Extract<ScrubbableRumEvent, { type: 'error' }>['error']

function changesUnderRedaction(text: string | undefined): boolean {
  return text !== undefined && redactSensitiveText(text) !== text
}

function hasSensitiveCause({ causes = [] }: ScrubbableError): boolean {
  return causes.some(
    ({ message, stack }) =>
      changesUnderRedaction(message) || changesUnderRedaction(stack),
  )
}

function scrubError(error: ScrubbableError): void {
  error.message = redactSensitiveText(error.message)
  if (error.stack) error.stack = redactSensitiveText(error.stack)
  if (error.resource) error.resource.url = stripUrlQuery(error.resource.url)
}

function scrubPayload(event: ScrubbableRumEvent): void {
  switch (event.type) {
    case 'error':
      scrubError(event.error)
      return
    case 'resource':
      event.resource.url = stripUrlQuery(event.resource.url)
      return
    case 'action':
      if (event.action.target)
        event.action.target.name = redactSensitiveText(event.action.target.name)
  }
}

export function billingWebRumBeforeSend(event: ScrubbableRumEvent): boolean {
  if (
    event.type === 'error' &&
    (isRumErrorNoise(event.error) || hasSensitiveCause(event.error))
  )
    return false

  event.view.url = stripUrlQuery(event.view.url)
  if (event.view.referrer)
    event.view.referrer = stripUrlQuery(event.view.referrer)
  scrubPayload(event)
  return true
}

export function addRumAction(name: string, context: object): void {
  if (datadogRum.getInitConfiguration()) datadogRum.addAction(name, context)
}

export function setRumUser(id: string): void {
  if (datadogRum.getInitConfiguration()) datadogRum.setUser({ id })
}

export function clearRumUser(): void {
  if (datadogRum.getInitConfiguration()) datadogRum.clearUser()
}

export function reportBillingWebError(
  cause: unknown,
  { errorType, context }: ReportBillingWebErrorOptions,
): void {
  try {
    const error = cause instanceof Error ? cause : new Error(String(cause))
    console.error(
      `${REPORTED_ERROR_PREFIX}${errorType}`,
      redactSensitiveText(error.message),
    )
    datadogRum.addError(
      Object.assign(new Error(error.message), {
        name: errorType,
        stack: error.stack,
      }),
      {
        ...context,
        error_type: errorType,
        surface: 'billing',
        billing_surface: 'billing_web',
      },
    )
  } catch {
    return
  }
}
