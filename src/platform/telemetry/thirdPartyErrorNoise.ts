import type { ErrorEvent, EventHint } from '@sentry/vue'

import { isThirdPartyErrorNoise } from '@comfyorg/shared-frontend-utils/telemetry'

import { isAbortError } from '@/utils/typeGuardUtil'

import type { TelemetryErrorOrigin } from './errorOrigin'
import { classifyTelemetryErrorOrigin } from './errorOrigin'

function messageFrom(value: unknown): string | undefined {
  try {
    if (typeof value === 'string') return value
    if (
      typeof value === 'object' &&
      value !== null &&
      'message' in value &&
      typeof value.message === 'string'
    )
      return value.message
    return undefined
  } catch {
    return undefined
  }
}

function exceptionValueFrom(value: unknown): string[] {
  try {
    if (typeof value !== 'object' || value === null || !('value' in value))
      return []
    return typeof value.value === 'string' ? [value.value] : []
  } catch {
    return []
  }
}

function exceptionTypeFrom(value: unknown): unknown {
  try {
    return typeof value === 'object' && value !== null && 'type' in value
      ? value.type
      : undefined
  } catch {
    return undefined
  }
}

/**
 * Drops a browser-extension messaging failure that the app never emits, and
 * events whose thrown error is an AbortError. That also drops timeouts
 * implemented as a bare `controller.abort()`; the noise reduction is worth it.
 * Chained causes are ignored so a first-party error wrapping one is kept.
 */
export function sentryThirdPartyErrorFilter(
  event: ErrorEvent,
  hint: EventHint
): ErrorEvent | null {
  try {
    if (
      isAbortError(hint.originalException) ||
      exceptionTypeFrom(event.exception?.values?.at(-1)) === 'AbortError'
    )
      return null
    if (
      isThirdPartyErrorNoise(messageFrom(hint.originalException)) ||
      isThirdPartyErrorNoise(event.message)
    )
      return null
    const exceptionMessages =
      event.exception?.values?.flatMap(exceptionValueFrom) ?? []
    return exceptionMessages.length > 0 &&
      exceptionMessages.every(isThirdPartyErrorNoise)
      ? null
      : event
  } catch {
    return event
  }
}

/**
 * The translation-safe `insertBefore` patch only forwards the caller's insert,
 * so it is skipped when attributing an error: a vendor tag script run by that
 * insert belongs to the vendor that inserted it.
 */
const DOM_INSERT_PASS_THROUGH = /(?:^|\.)insertBefore$/

export function tagSentryNonFirstPartyOrigin(event: ErrorEvent): ErrorEvent {
  try {
    const frames = event.exception?.values?.at(-1)?.stacktrace?.frames ?? []
    let origin: TelemetryErrorOrigin | undefined
    for (let index = frames.length - 1; index >= 0; index--) {
      const frame = frames[index]
      const normalized = (frame.abs_path ?? frame.filename)?.trim()
      if (
        !normalized ||
        normalized === '<anonymous>' ||
        normalized === '[native code]' ||
        normalized === 'native'
      )
        continue
      origin = classifyTelemetryErrorOrigin(normalized)
      if (
        origin.origin !== 'first_party' ||
        !DOM_INSERT_PASS_THROUGH.test(frame.function ?? '')
      )
        break
    }
    if (!origin) return event

    if (origin.origin === 'first_party') return event

    return {
      ...event,
      tags: {
        ...event.tags,
        error_origin: origin.origin,
        ...(origin.origin === 'extension' && {
          extension: origin.extension
        })
      }
    }
  } catch {
    return event
  }
}
