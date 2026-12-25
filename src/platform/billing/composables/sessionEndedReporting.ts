import type { ReportErrorOptions } from '@comfyorg/telemetry/reportError'

import {
  isAccountScheduledForDeletion,
  WorkspaceApiError,
} from '@/platform/remote/ingest/ingestApiError'

/**
 * Returns Sentry routing options for an authentication-denied billing read,
 * including an account scheduled for deletion (the session is ending).
 */
export function sessionEndedReporting(
  error: unknown,
): Pick<ReportErrorOptions, 'sentryMode'> {
  const sessionEnded =
    error instanceof WorkspaceApiError &&
    (error.status === 401 ||
      error.code === 'NOT_AUTHENTICATED' ||
      isAccountScheduledForDeletion(error))
  return sessionEnded ? { sentryMode: 'never' } : {}
}
