import type { ReportErrorOptions } from '@comfyorg/telemetry/reportError'

/** A refused user data load, delete or rename; no file path, so reports group. */
export class UserFileRequestError extends Error {
  constructor(
    readonly action: 'load' | 'delete' | 'rename',
    readonly status: number,
    statusText: string,
  ) {
    super(`Failed to ${action} file: ${status} ${statusText}`)
  }
}

/** A user file load still rate-limited (429) after the fetch retry budget. */
export function isRateLimitedUserFileLoad(error: unknown): boolean {
  return (
    error instanceof UserFileRequestError &&
    error.action === 'load' &&
    error.status === 429
  )
}

/** Disables Sentry reporting for a rate-limited (429) user file load. */
export function rateLimitedLoadReporting(
  error: unknown,
): Pick<ReportErrorOptions, 'sentryMode'> {
  return isRateLimitedUserFileLoad(error) ? { sentryMode: 'never' } : {}
}
