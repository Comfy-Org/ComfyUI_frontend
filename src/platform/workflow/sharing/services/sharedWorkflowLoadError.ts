import { reportError } from '@comfyorg/telemetry/reportError'

export class SharedWorkflowLoadError extends Error {
  readonly status: number | null

  constructor(status: number | null, message?: string) {
    super(message ?? `Failed to load shared workflow: ${status ?? 'unknown'}`)
    this.name = 'SharedWorkflowLoadError'
    this.status = status
  }
}

/**
 * A share that no longer exists (404) or a request the browser never
 * completed (offline, aborted, page closed) is an expected outcome the
 * user already sees as a toast or error state, not a frontend bug.
 */
function isExpectedLoadFailure(error: unknown): boolean {
  return (
    error instanceof SharedWorkflowLoadError &&
    (error.status === null || error.status === 404)
  )
}

/**
 * Reports a failed shared-workflow read. Expected failures go to RUM as
 * warnings only; anything else stays a Sentry error.
 */
export function reportSharedWorkflowLoadFailure(
  error: unknown,
  errorType: string,
  shareId: string,
): void {
  reportError(error, {
    surface: 'platform',
    errorType,
    context: { shareId },
    ...(isExpectedLoadFailure(error)
      ? { level: 'warning', sentryMode: 'never' }
      : {}),
  })
}
