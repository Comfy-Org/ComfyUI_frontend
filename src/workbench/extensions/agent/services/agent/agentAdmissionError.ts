import type { ReportErrorOptions } from '@comfyorg/telemetry/reportError'

import { zAgentAdmissionError } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { AgentApiError } from '@/workbench/extensions/agent/services/agent/agentRestClient'

export function parseAdmissionError(error: unknown) {
  if (!(error instanceof AgentApiError)) return undefined
  const parsed = zAgentAdmissionError.safeParse(error.body)
  if (!parsed.success) return undefined
  const expectedStatus =
    parsed.data.error.type === 'PAYMENT_REQUIRED' ? 402 : 503
  if (error.status !== expectedStatus) return undefined
  return { ...parsed.data.error, retryAfterSeconds: error.retryAfterSeconds }
}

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
