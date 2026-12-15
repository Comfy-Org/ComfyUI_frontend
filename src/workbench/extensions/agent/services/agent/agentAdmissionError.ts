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
