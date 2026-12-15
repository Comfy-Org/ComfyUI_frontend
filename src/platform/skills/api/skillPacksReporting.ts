import type { ReportErrorOptions } from '@comfyorg/telemetry/reportError'

import {
  isLoopbackOnlyRefusal,
  SkillPacksApiError
} from '@/platform/skills/api/skillsApi'

/**
 * Keeps expected refusals (an ended session, the local host's loopback-only
 * fence) out of Sentry; Datadog still counts them.
 */
export function skillPacksReporting(
  error: unknown
): Pick<ReportErrorOptions, 'sentryMode'> {
  const expected =
    (error instanceof SkillPacksApiError && error.status === 401) ||
    isLoopbackOnlyRefusal(error)
  return expected ? { sentryMode: 'never' } : {}
}

/**
 * Fetch reporting: also keeps a 429 out of Sentry, since a fetch reaches it
 * only after the fetch layer's retries ran out (cloud rate limiting). A user
 * action such as a delete is not retried, so it keeps {@link skillPacksReporting}.
 */
export function skillFetchReporting(
  error: unknown
): Pick<ReportErrorOptions, 'sentryMode'> {
  return error instanceof SkillPacksApiError && error.status === 429
    ? { sentryMode: 'never' }
    : skillPacksReporting(error)
}
