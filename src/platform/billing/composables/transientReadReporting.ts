import type { ReportErrorOptions } from '@comfyorg/telemetry/reportError'

import { sessionEndedReporting } from '@/platform/billing/composables/sessionEndedReporting'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'

/** True when a billing read was dropped, timed out or aborted before any answer. */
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

/** Keeps an unanswered or session-ended background billing read out of Sentry. */
export function transientReadReporting(
  error: unknown,
): Pick<ReportErrorOptions, 'sentryMode'> {
  return isUnansweredRead(error)
    ? { sentryMode: 'never' }
    : sessionEndedReporting(error)
}
