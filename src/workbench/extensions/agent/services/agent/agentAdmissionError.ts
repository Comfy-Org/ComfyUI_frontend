import type { ReportErrorOptions } from '@comfyorg/telemetry/reportError'

import { zAgentAdmissionError } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { AgentApiError } from '@/workbench/extensions/agent/services/agent/agentRestClient'

/**
 * Reads a send refused by admission (402 PAYMENT_REQUIRED or 503
 * SERVICE_UNAVAILABLE with an admission reason). The body type must match
 * the status, so a bare 402 or a mismatched pair is not an admission refusal.
 */
export function parseAdmissionError(error: unknown) {
  if (!(error instanceof AgentApiError)) return undefined
  const parsed = zAgentAdmissionError.safeParse(error.body)
  if (!parsed.success) return undefined
  const expectedStatus =
    parsed.data.error.type === 'PAYMENT_REQUIRED' ? 402 : 503
  if (error.status !== expectedStatus) return undefined
  return { ...parsed.data.error, retryAfterSeconds: error.retryAfterSeconds }
}

/**
 * Datadog-only reporting for a 402 admission refusal (out of credits, budget
 * reached, blocked workspace): account state the chat already shows inline.
 * A 503 billing outage and anything else returns undefined and stays in Sentry.
 */
export function paymentRefusalReporting(
  error: unknown,
  { reattached }: { reattached?: boolean } = {},
): ReportErrorOptions | undefined {
  const admission = parseAdmissionError(error)
  if (
    !admission ||
    admission.type !== 'PAYMENT_REQUIRED' ||
    !(error instanceof AgentApiError)
  )
    return undefined
  return {
    surface: 'agent',
    errorType: 'agent_send_admission_refused',
    level: 'warning',
    sentryMode: 'never',
    tags: {
      status: error.status,
      operation: error.operation,
      reason: admission.reason,
      reattached,
    },
  }
}
