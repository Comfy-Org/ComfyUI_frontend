import type { ReportErrorOptions } from '@comfyorg/telemetry/reportError'

import { sessionEndedReporting } from '@/platform/billing/composables/sessionEndedReporting'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'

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

export function transientReadReporting(
  error: unknown,
): Pick<ReportErrorOptions, 'sentryMode'> {
  return isUnansweredRead(error)
    ? { sentryMode: 'never' }
    : sessionEndedReporting(error)
}
