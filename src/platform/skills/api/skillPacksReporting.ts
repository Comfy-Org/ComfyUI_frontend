import type { ReportErrorOptions } from '@comfyorg/telemetry/reportError'

import { isAccountScheduledForDeletion } from '@/platform/remote/ingest/ingestApiError'
import {
  isClientHeaderMissingRefusal,
  isLoopbackOnlyRefusal,
  SkillPacksApiError,
} from '@/platform/skills/api/skillsApi'

/**
 * Keeps expected refusals (an ended or still-settling session, an account
 * scheduled for deletion, the local host's loopback-only fence) out of
 * Sentry; Datadog still counts them.
 */
export function skillPacksReporting(
  error: unknown,
): Pick<ReportErrorOptions, 'sentryMode'> {
  const expected =
    (error instanceof SkillPacksApiError && error.status === 401) ||
    isClientHeaderMissingRefusal(error) ||
    (error instanceof SkillPacksApiError &&
      error.status === 403 &&
      isAccountScheduledForDeletion(error)) ||
    isLoopbackOnlyRefusal(error)
  return expected ? { sentryMode: 'never' } : {}
}

/** {@link skillPacksReporting} for fetches, which also keeps a 429 out of Sentry. */
export function skillFetchReporting(
  error: unknown,
): Pick<ReportErrorOptions, 'sentryMode'> {
  return error instanceof SkillPacksApiError && error.status === 429
    ? { sentryMode: 'never' }
    : skillPacksReporting(error)
}
