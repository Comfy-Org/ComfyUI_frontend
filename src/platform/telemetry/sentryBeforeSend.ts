import type { ErrorEvent, EventHint } from '@sentry/vue'

import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { isRateLimitedUserFileLoad } from '@/platform/workflow/management/stores/userFileRequestError'

import { tagSentryEvaluatedCommandCaller } from './sentryEvaluatedCommandCaller'
import { tagSentryStaleChunkCause } from './sentryStaleChunkCause'
import {
  sentryThirdPartyErrorFilter,
  tagSentryNonFirstPartyOrigin,
} from './thirdPartyErrorNoise'
import { addVueDirectiveDiagnostics } from './vueDirectiveErrorDiagnostics'

/**
 * Groups a `WorkspaceApiError` by what failed rather than where it was
 * caught, so each endpoint and server response gets its own Sentry issue.
 * Errors without an `operation`, such as SDK operation refusals, keep Sentry's
 * default grouping.
 */
function groupWorkspaceApiError(
  event: ErrorEvent,
  hint: EventHint,
): ErrorEvent {
  const error = hint.originalException
  if (!(error instanceof WorkspaceApiError)) return event

  const status = error.status === undefined ? 'none' : String(error.status)
  const code = error.code ?? 'none'
  const { operation } = error

  return {
    ...event,
    tags: {
      ...event.tags,
      workspace_api_status: status,
      workspace_api_code: code,
      ...(operation && { workspace_api_operation: operation }),
    },
    ...(operation && { fingerprint: [error.name, operation, status, code] }),
  }
}

const SIGNED_OUT_CODE = 'not_authenticated'
const NOT_AUTHENTICATED_CODES: ReadonlySet<unknown> = new Set([
  SIGNED_OUT_CODE,
  'auth_header_unavailable',
])

function hasDefaultFingerprint(event: ErrorEvent): boolean {
  const { fingerprint } = event
  return (
    !fingerprint?.length ||
    (fingerprint.length === 1 && fingerprint[0] === '{{ default }}')
  )
}

function hasCallerErrorLevel(hint: EventHint): boolean {
  const context = hint.captureContext
  return (
    typeof context === 'object' &&
    'level' in context &&
    context.level === 'error'
  )
}

function groupNotAuthenticatedError(
  event: ErrorEvent,
  hint: EventHint,
): ErrorEvent {
  const error = hint.originalException
  if (!(error instanceof Error) || error.name !== 'AuthStoreError') return event
  const code = 'code' in error ? error.code : undefined
  if (typeof code !== 'string' || !NOT_AUTHENTICATED_CODES.has(code)) {
    return event
  }
  const caller = event.tags?.error_type
  return {
    ...event,
    tags: { ...event.tags, auth_store_code: code },
    ...(hasDefaultFingerprint(event) && {
      fingerprint: [
        error.name,
        code,
        typeof caller === 'string' ? caller : 'none',
      ],
    }),
    ...(code === SIGNED_OUT_CODE &&
      !hasCallerErrorLevel(hint) &&
      (event.level ?? 'error') === 'error' && { level: 'warning' }),
  }
}

export function sentryBeforeSend(
  event: ErrorEvent,
  hint: EventHint,
): ErrorEvent | null {
  // Datadog already has it (workflow_load_failure); drop the rethrow's capture.
  if (isRateLimitedUserFileLoad(hint.originalException)) return null
  const kept = sentryThirdPartyErrorFilter(event, hint)
  return (
    kept &&
    groupNotAuthenticatedError(
      groupWorkspaceApiError(
        tagSentryEvaluatedCommandCaller(
          tagSentryNonFirstPartyOrigin(
            tagSentryStaleChunkCause(addVueDirectiveDiagnostics(kept, hint)),
          ),
        ),
        hint,
      ),
      hint,
    )
  )
}
