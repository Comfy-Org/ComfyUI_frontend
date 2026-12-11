import type { ReportErrorOptions } from '@comfyorg/telemetry/reportError'

import { sessionEndedReporting } from '@/platform/billing/composables/sessionEndedReporting'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'

/**
 * True when a billing read never got an answer: the request was dropped,
 * timed out or aborted before a response arrived. A timeout that fires while
 * the body is still streaming reaches callers as the bare `DOMException`.
 */
export function isUnansweredRead(error: unknown): boolean {
  if (error instanceof DOMException) {
    return error.name === 'TimeoutError' || error.name === 'AbortError'
  }
  return (
    error instanceof WorkspaceApiError &&
    error.status === undefined &&
    (error.code === undefined || error.code === 'REQUEST_FAILED')
  )
}

/**
 * Sentry routing for a background billing read that the next read retries:
 * a read that got no answer, or that outlived its session, stays in Datadog
 * only. Server responses (5xx, 403, malformed bodies) keep the default.
 */
export function transientReadReporting(
  error: unknown
): Pick<ReportErrorOptions, 'sentryMode'> {
  return isUnansweredRead(error)
    ? { sentryMode: 'never' }
    : sessionEndedReporting(error)
}
