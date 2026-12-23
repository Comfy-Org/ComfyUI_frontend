import {
  ASSERTION_FAILURE_PREFIX,
  hasRumAssertReporter,
} from '@comfyorg/shared-frontend-utils/assert'
import { isRumErrorNoise } from '@comfyorg/shared-frontend-utils/telemetry'
import {
  redactTelemetryUrls,
  redactTelemetryValues,
} from '@comfyorg/telemetry/redactTelemetryUrls'
import type {
  RumActionEvent,
  RumBeforeSend,
  RumErrorEvent,
  RumLongTaskEvent,
  RumViewEvent,
} from '@datadog/browser-rum'

import {
  CUSTOM_NODE_FAILURES_TRUNCATED_FIELD,
  CUSTOM_NODE_LOAD_ERROR_TYPE,
  getCustomNodeFailureSignals,
} from './customNodeLoadTelemetry'
import type { TelemetryErrorOrigin } from './errorOrigin'
import { classifyTelemetryErrorOrigin } from './errorOrigin'

const FIREBASE_PENDING_PROMISE_ASSERTION =
  'INTERNAL ASSERTION FAILED: Pending promise was never set'
const FIREBASE_PENDING_PROMISE_FINGERPRINT = 'firebase-auth-pending-promise'

function fingerprintFirebasePendingPromise(event: RumErrorEvent): void {
  if (event.error.message.endsWith(FIREBASE_PENDING_PROMISE_ASSERTION)) {
    event.error.fingerprint = FIREBASE_PENDING_PROMISE_FINGERPRINT
  }
}

/**
 * RUM collects `console.error` on its own, so a reported assertion arrives
 * twice — untagged from the console, and tagged.
 */
function isConsoleEchoOfReportedAssertion(event: RumErrorEvent): boolean {
  return (
    hasRumAssertReporter() &&
    event.error.source === 'console' &&
    event.error.message.startsWith(ASSERTION_FAILURE_PREFIX)
  )
}

function shouldKeepRumEvent(event: Parameters<RumBeforeSend>[0]): boolean {
  if (event.type !== 'error') return true
  if (isConsoleEchoOfReportedAssertion(event)) return false
  if (hasUnmodifiableUrlMetadata(event)) return false
  return !isRumErrorNoise(event.error)
}

function hasUnmodifiableUrlMetadata(event: RumErrorEvent): boolean {
  const values = [
    event.error.type,
    ...(event.error.causes ?? []).flatMap((cause) => [
      cause.type,
      cause.message,
      cause.stack,
    ]),
  ]
  return values.some(
    (value) =>
      typeof value === 'string' && redactTelemetryUrls(value) !== value,
  )
}

function tagRumErrorOrigin(event: RumErrorEvent): void {
  try {
    const context = event.context ?? {}
    const errorOrigin = isCustomNodeLoadReport(context)
      ? classifyCustomNodeLoadReport(context, event.error.stack)
      : classifyTelemetryErrorOrigin(event.error.stack)
    const existingErrorContext = event.context?.error
    const errorContext =
      typeof existingErrorContext === 'object' && existingErrorContext !== null
        ? existingErrorContext
        : {}

    event.context = {
      ...event.context,
      error: { ...errorContext, ...errorOrigin },
    }
  } catch {
    return
  }
}

function redactRumView(event: Parameters<RumBeforeSend>[0]): void {
  event.view.url = redactTelemetryUrls(event.view.url)
  if (event.view.referrer) {
    event.view.referrer = redactTelemetryUrls(event.view.referrer)
  }
}

function redactRumAction(event: RumActionEvent): void {
  if (event.action.target?.name) {
    event.action.target.name = redactTelemetryUrls(event.action.target.name)
  }
}

function redactRumLongTask(event: RumLongTaskEvent): void {
  for (const script of event.long_task.scripts ?? []) {
    if (script.source_url) {
      script.source_url = redactTelemetryUrls(script.source_url)
    }
    // A `classic-script` invoker is the script's own `src`, query string included.
    if (script.invoker) {
      script.invoker = redactTelemetryUrls(script.invoker)
    }
  }
}

function redactRumViewPerformance(event: RumViewEvent): void {
  if (event.view.performance?.lcp?.resource_url) {
    event.view.performance.lcp.resource_url = redactTelemetryUrls(
      event.view.performance.lcp.resource_url,
    )
  }
}

function getCustomNodeFailureOrigins(
  context: Record<string, unknown>,
): TelemetryErrorOrigin[] {
  const failures = context.failures
  if (!Array.isArray(failures)) return []

  return failures.map((failure: unknown) => {
    const signals = getCustomNodeFailureSignals(failure)
    const origins = signals.map(classifyTelemetryErrorOrigin)
    return (
      origins.find((origin) => origin.origin === 'extension') ??
      origins.find((origin) => origin.origin === 'first_party') ?? {
        origin: 'third_party',
      }
    )
  })
}

function classifyCustomNodeLoadReport(
  context: Record<string, unknown>,
  stack?: string,
): TelemetryErrorOrigin {
  if (context[CUSTOM_NODE_FAILURES_TRUNCATED_FIELD] === true) {
    return { origin: 'first_party' }
  }

  const origins = getCustomNodeFailureOrigins(context)
  const extensionOrigin = origins.find(
    (
      origin,
    ): origin is Extract<TelemetryErrorOrigin, { origin: 'extension' }> =>
      origin.origin === 'extension',
  )

  if (
    extensionOrigin &&
    origins.every(
      (origin) =>
        origin.origin === 'extension' &&
        origin.extension === extensionOrigin.extension,
    )
  ) {
    return extensionOrigin
  }

  return origins.length > 0
    ? { origin: 'first_party' }
    : classifyTelemetryErrorOrigin(stack)
}

function isCustomNodeLoadReport(context: Record<string, unknown>): boolean {
  return context.error_type === CUSTOM_NODE_LOAD_ERROR_TYPE
}

export const rumBeforeSend: RumBeforeSend = (event) => {
  if (!shouldKeepRumEvent(event)) return false
  if (event.type === 'resource') {
    event.resource.url = redactTelemetryUrls(event.resource.url)
  }
  if (event.type === 'error') {
    fingerprintFirebasePendingPromise(event)
    tagRumErrorOrigin(event)
    event.error.message = redactTelemetryUrls(event.error.message)
    if (event.error.stack) {
      event.error.stack = redactTelemetryUrls(event.error.stack)
    }
    if (event.error.handling_stack) {
      event.error.handling_stack = redactTelemetryUrls(
        event.error.handling_stack,
      )
    }
    if (event.error.resource?.url) {
      event.error.resource.url = redactTelemetryUrls(event.error.resource.url)
    }
  }
  redactRumView(event)
  if (event.type === 'action') redactRumAction(event)
  if (event.type === 'long_task') redactRumLongTask(event)
  if (event.type === 'view') redactRumViewPerformance(event)
  event.context = redactTelemetryValues(event.context) ?? {}
  return true
}
