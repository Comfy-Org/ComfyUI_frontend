import { isThirdPartyErrorNoise } from '@comfyorg/shared-frontend-utils/telemetry'
import type { ErrorEvent, EventHint, StackFrame } from '@sentry/vue'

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

const WALLET_PROVIDER_CODES: ReadonlySet<unknown> = new Set([4001, 4900, 4901])
const WALLET_USER_REJECTED = /^user rejected the request\.?$/i

function isWalletProviderRejection(reason: unknown): boolean {
  if (reason instanceof Error) return false
  if (typeof reason === 'string') return WALLET_USER_REJECTED.test(reason)
  return (
    typeof reason === 'object' &&
    reason !== null &&
    WALLET_PROVIDER_CODES.has(Reflect.get(reason, 'code'))
  )
}

function isFramelessWalletRejection(
  exception: unknown,
  reason: unknown,
): boolean {
  if (typeof exception !== 'object' || exception === null) return false
  return (
    framePathsFrom(exception).length === 0 && isWalletProviderRejection(reason)
  )
}

function isFakeXhrRejection(exception: unknown, reason: unknown): boolean {
  if (typeof exception !== 'object' || exception === null) return false
  return (
    framePathsFrom(exception).length === 0 &&
    typeof reason === 'object' &&
    reason !== null &&
    'RESPONSE_TYPE_STREAM' in reason &&
    'readyState' in reason
  )
}

const EXTENSION_STORAGE_WRITE = /^Failed to insert value [\s\S]* for key \S+$/

function isFramelessExtensionStorageWrite(exception: unknown): boolean {
  if (typeof exception !== 'object' || exception === null) return false
  const message = stringField(exception, 'value')
  return (
    message !== undefined &&
    framePathsFrom(exception).length === 0 &&
    EXTENSION_STORAGE_WRITE.test(message)
  )
}

const NATIVE_MEDIA_CONTROLS = new Set([
  'webkitEnterFullscreen',
  'requestPictureInPicture',
])

function isNativeMediaControlsError(exception: unknown): boolean {
  if (typeof exception !== 'object' || exception === null) return false
  const stacktrace: unknown = Reflect.get(exception, 'stacktrace')
  if (typeof stacktrace !== 'object' || stacktrace === null) return false
  const frames: unknown = Reflect.get(stacktrace, 'frames')
  if (!Array.isArray(frames) || frames.length === 0) return false
  const nativeFunctions = frames.map((frame: unknown) =>
    typeof frame === 'object' &&
    frame !== null &&
    (stringField(frame, 'abs_path') ?? stringField(frame, 'filename')) ===
      '[native code]'
      ? stringField(frame, 'function')
      : null,
  )
  return (
    nativeFunctions.every((name) => name !== null) &&
    nativeFunctions.some((name) => name && NATIVE_MEDIA_CONTROLS.has(name))
  )
}

const FOREIGN_LATIN1_LOOKUP =
  /^undefined is not an object \(evaluating '[\w$]+\[[\w$]+\]\.asLatin1String'\)$/

/**
 * A Safari focus listener that no Comfy bundle ships (likely an extension)
 * throws inside the browser's own `focus()` call, so the innermost frame is
 * native code and the only located frames are ours. `asLatin1String` appears
 * nowhere in the app or its dependencies.
 */
function isForeignFocusListenerError(exception: unknown): boolean {
  if (typeof exception !== 'object' || exception === null) return false
  const message = stringField(exception, 'value')
  if (
    stringField(exception, 'type') !== 'TypeError' ||
    message === undefined ||
    !FOREIGN_LATIN1_LOOKUP.test(message)
  )
    return false
  const stacktrace: unknown = Reflect.get(exception, 'stacktrace')
  if (typeof stacktrace !== 'object' || stacktrace === null) return false
  const frames: unknown = Reflect.get(stacktrace, 'frames')
  if (!Array.isArray(frames)) return false
  const innermost: unknown = frames.at(-1)
  return (
    typeof innermost === 'object' &&
    innermost !== null &&
    (stringField(innermost, 'abs_path') ??
      stringField(innermost, 'filename')) === '[native code]'
  )
}

/**
 * Drops a browser-extension messaging failure that the app never emits,
 * storage failures thrown by vendor scripts (see `isVendorStorageError`),
 * frameless wallet provider rejections, frameless fake-XHR rejections,
 * frameless extension storage writes, errors thrown only by the browser's
 * native media controls, a foreign Safari focus listener's `asLatin1String`
 * lookup, and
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
    const exception = event.exception?.values?.at(-1)
    if (
      isVendorStorageError(exception) ||
      isFramelessWalletRejection(exception, hint.originalException) ||
      isFakeXhrRejection(exception, hint.originalException) ||
      isFramelessExtensionStorageWrite(exception) ||
      isNativeMediaControlsError(exception) ||
      isForeignFocusListenerError(exception)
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

const DOM_INSERT_PASS_THROUGH = /(?:^|\.)insertBefore$/

const UNLOCATED_FRAME_PATHS = new Set([
  '<anonymous>',
  '[native code]',
  'native',
])

const framePath = (frame: StackFrame) =>
  (frame.abs_path ?? frame.filename)?.trim()

/**
 * Walks from the top frame to the first located frame that decides the
 * origin, stepping past the app's `insertBefore` patch so a vendor script it
 * inserted is still attributed to that vendor.
 */
function locatedFrameOrigin(
  frames: StackFrame[],
): TelemetryErrorOrigin | undefined {
  let origin: TelemetryErrorOrigin | undefined
  for (let index = frames.length - 1; index >= 0; index--) {
    const frame = frames[index]
    const path = framePath(frame)
    if (!path || UNLOCATED_FRAME_PATHS.has(path)) continue
    origin = classifyTelemetryErrorOrigin(path)
    if (
      origin.origin !== 'first_party' ||
      !DOM_INSERT_PASS_THROUGH.test(frame.function ?? '')
    )
      return origin
  }
  return origin
}

function isEvaluatedCodeFrame(frame: StackFrame): boolean {
  if (frame.lineno === undefined) return false
  const path = framePath(frame)
  return !path || path === '<anonymous>'
}

function stackOrigin(frames: StackFrame[]): TelemetryErrorOrigin | undefined {
  return (
    locatedFrameOrigin(frames) ??
    (frames.some(isEvaluatedCodeFrame) ? { origin: 'third_party' } : undefined)
  )
}

const FOREIGN_THROWN_VALUES: ReadonlySet<unknown> = new Set(['illegal access'])

function thrownValueOrigin(
  event: ErrorEvent,
): TelemetryErrorOrigin | undefined {
  const values = event.exception?.values ?? []
  return values.length > 0 &&
    values.every((value) => FOREIGN_THROWN_VALUES.has(value.value))
    ? { origin: 'third_party' }
    : undefined
}

/**
 * Tags an error whose attributable stack frame is not app code, or whose
 * thrown value only a third party raises.
 */
export function tagSentryNonFirstPartyOrigin(event: ErrorEvent): ErrorEvent {
  try {
    const origin =
      thrownValueOrigin(event) ??
      stackOrigin(event.exception?.values?.at(-1)?.stacktrace?.frames ?? [])
    if (!origin || origin.origin === 'first_party') return event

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
