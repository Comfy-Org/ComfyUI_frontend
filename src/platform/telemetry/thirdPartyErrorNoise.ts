import { isThirdPartyErrorNoise } from '@comfyorg/shared-frontend-utils/telemetry'
import type { ErrorEvent, EventHint } from '@sentry/vue'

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

const VENDOR_SCRIPT_PATHS = [
  /\/assets\/in-app-plugin-[\w-]+\.js(?:[?#]|$)/,
  /^https?:\/\/www\.googletagmanager\.com\/gtm\.js(?:[?#]|$)/,
]

const STORAGE_ACCESS_DENIED =
  /^Failed to read the '(?:local|session)Storage' property from 'Window'/

function stringField(value: object, key: string): string | undefined {
  const field: unknown = Reflect.get(value, key)
  return typeof field === 'string' ? field : undefined
}

function framePathsFrom(exception: object): string[] {
  const stacktrace: unknown = Reflect.get(exception, 'stacktrace')
  if (typeof stacktrace !== 'object' || stacktrace === null) return []
  const frames: unknown = Reflect.get(stacktrace, 'frames')
  if (!Array.isArray(frames)) return []
  return frames.flatMap((frame: unknown) => {
    if (typeof frame !== 'object' || frame === null) return []
    const path = (
      stringField(frame, 'abs_path') ?? stringField(frame, 'filename')
    )?.trim()
    return path && path !== '<anonymous>' && path !== '[native code]'
      ? [path]
      : []
  })
}

const isVendorScript = (path: string) =>
  VENDOR_SCRIPT_PATHS.some((pattern) => pattern.test(path))

function isVendorStorageError(exception: unknown): boolean {
  if (typeof exception !== 'object' || exception === null) return false
  const paths = framePathsFrom(exception)
  if (paths.length === 0) return false
  const type = stringField(exception, 'type')
  if (type === 'QuotaExceededError') return paths.every(isVendorScript)
  const message = stringField(exception, 'value')
  return (
    type === 'SecurityError' &&
    message !== undefined &&
    STORAGE_ACCESS_DENIED.test(message) &&
    paths.some(isVendorScript)
  )
}

/**
 * Drops a browser-extension messaging failure that the app never emits,
 * storage failures thrown by vendor scripts (see `isVendorStorageError`), and
 * events whose thrown error is an AbortError. That also drops timeouts
 * implemented as a bare `controller.abort()`; the noise reduction is worth it.
 * Chained causes are ignored so a first-party error wrapping one is kept.
 */
export function sentryThirdPartyErrorFilter(
  event: ErrorEvent,
  hint: EventHint,
): ErrorEvent | null {
  try {
    if (
      isAbortError(hint.originalException) ||
      exceptionTypeFrom(event.exception?.values?.at(-1)) === 'AbortError'
    )
      return null
    if (isVendorStorageError(event.exception?.values?.at(-1))) return null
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

const DOM_INSERT_PASS_THROUGH = /(?:^|\.)insertBefore$/

/**
 * Tags an error whose attributable stack frame is not app code. A stack with
 * no located frame but at least one `<anonymous>` frame is tagged third-party
 * too: app code always runs from a bundled script URL and never evaluates
 * code, so such a stack comes from a console, extension or injected script.
 */
export function tagSentryNonFirstPartyOrigin(event: ErrorEvent): ErrorEvent {
  try {
    const frames = event.exception?.values?.at(-1)?.stacktrace?.frames ?? []
    let origin: TelemetryErrorOrigin | undefined
    let sawAnonymousFrame = false
    for (let index = frames.length - 1; index >= 0; index--) {
      const frame = frames[index]
      const normalized = (frame.abs_path ?? frame.filename)?.trim()
      if (normalized === '<anonymous>') {
        sawAnonymousFrame = true
        continue
      }
      if (
        !normalized ||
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
    if (!origin && sawAnonymousFrame) origin = { origin: 'third_party' }
    if (!origin) return event

    if (origin.origin === 'first_party') return event

    return {
      ...event,
      tags: {
        ...event.tags,
        error_origin: origin.origin,
        ...(origin.origin === 'extension' && {
          extension: origin.extension,
        }),
      },
    }
  } catch {
    return event
  }
}
