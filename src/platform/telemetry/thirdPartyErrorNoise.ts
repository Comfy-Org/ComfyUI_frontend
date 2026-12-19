import type { ErrorEvent, EventHint } from '@sentry/vue'

import { isThirdPartyErrorNoise } from '@comfyorg/shared-frontend-utils/telemetry'

import { isAbortError } from '@/utils/typeGuardUtil'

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

export function tagSentryNonFirstPartyOrigin(event: ErrorEvent): ErrorEvent {
  try {
    const frames = event.exception?.values?.at(-1)?.stacktrace?.frames ?? []
    let path: string | undefined
    for (let index = frames.length - 1; index >= 0; index--) {
      const candidate = frames[index]?.abs_path ?? frames[index]?.filename
      const normalized = candidate?.trim()
      if (
        normalized &&
        normalized !== '<anonymous>' &&
        normalized !== '[native code]' &&
        normalized !== 'native'
      ) {
        path = normalized
        break
      }
    }
    if (!path) return event

    const origin = classifyTelemetryErrorOrigin(path)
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
