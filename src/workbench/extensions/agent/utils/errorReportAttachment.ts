import { promiseTimeout } from '@vueuse/core'

import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'
import type {
  AgentErrorReport,
  AgentErrorReportProducer
} from '@/platform/workflowErrors/askAgentPort'

/**
 * Markdown, because the agent can read it directly: `.md` sits in the readable attachment tier,
 * so `read_asset` returns its text rather than the agent having to be taught a new format.
 */
const REPORT_MEDIA_TYPE = 'text/markdown'
const REPORT_EXTENSION = '.md'

/**
 * Upper bound on an attached report. The attachment pipeline already refuses anything over
 * MAX_ATTACHMENT_BYTES (20 MB), so this is not a transport limit: it is a guard against sending
 * a pathological report at all, since a report that large is a defect in its producer rather
 * than something the agent can use.
 */
export const MAX_REPORT_BYTES = 2 * 1024 * 1024

/** Filesystem-safe slug for the error label, so the chip reads as the error it came from. */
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

/**
 * Wraps report text as a file the existing attachment pipeline can take. Returns undefined for
 * an empty or oversized report, so a caller can fall back to the inline summary alone rather
 * than attaching something useless.
 */
export function buildErrorReportFile(
  report: string,
  context: AgentErrorContext
): File | undefined {
  const text = report.trim()
  if (!text) return undefined

  const blob = new Blob([text], { type: REPORT_MEDIA_TYPE })
  if (blob.size > MAX_REPORT_BYTES) return undefined

  return new File([blob], errorReportFileName(context), {
    type: REPORT_MEDIA_TYPE
  })
}

const REPORT_TIMEOUT_MS = 20_000

export type ErrorReportOutcome =
  | { status: 'ready'; report: AgentErrorReport }
  | { status: 'timed_out' }

/** Runs a report producer, giving up once `timeoutMs` passes without a result. */
export function produceErrorReport(
  produce: AgentErrorReportProducer,
  timeoutMs = REPORT_TIMEOUT_MS
): Promise<ErrorReportOutcome> {
  return Promise.race([
    produce().then((report) => ({ status: 'ready' as const, report })),
    promiseTimeout(timeoutMs).then(() => ({ status: 'timed_out' as const }))
  ])
}
