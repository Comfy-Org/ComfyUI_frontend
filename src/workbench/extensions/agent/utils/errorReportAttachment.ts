import { promiseTimeout } from '@vueuse/core'

import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'
import type {
  AgentErrorReport,
  AgentErrorReportProducer,
} from '@/platform/workflowErrors/askAgentPort'

const REPORT_MEDIA_TYPE = 'text/markdown'
const REPORT_EXTENSION = '.md'

export const MAX_REPORT_BYTES = 2 * 1024 * 1024

function slugify(label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return slug || 'error'
}

export function errorReportFileName(context: AgentErrorContext): string {
  return `${slugify(context.label)}-report${REPORT_EXTENSION}`
}

export function buildErrorReportFile(
  report: string,
  context: AgentErrorContext,
): File | undefined {
  const text = report.trim()
  if (!text) return undefined

  const blob = new Blob([text], { type: REPORT_MEDIA_TYPE })
  if (blob.size > MAX_REPORT_BYTES) return undefined

  return new File([blob], errorReportFileName(context), {
    type: REPORT_MEDIA_TYPE,
  })
}

const REPORT_TIMEOUT_MS = 20_000

export type ErrorReportOutcome =
  | { status: 'ready'; report: AgentErrorReport }
  | { status: 'timed_out' }

/** Runs a report producer, giving up once `timeoutMs` passes without a result. */
export function produceErrorReport(
  produce: AgentErrorReportProducer,
  timeoutMs = REPORT_TIMEOUT_MS,
): Promise<ErrorReportOutcome> {
  return Promise.race([
    produce().then((report) => ({ status: 'ready' as const, report })),
    promiseTimeout(timeoutMs).then(() => ({ status: 'timed_out' as const })),
  ])
}
