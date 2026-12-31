import { reportError } from '@comfyorg/telemetry/reportError'

import type { AgentErrorReport } from '@/platform/workflowErrors/askAgentPort'
import { generateErrorReport } from '@/utils/errorReportUtil'

import { FALLBACK_EXCEPTION_TYPE } from './fallbackExceptionType'
import type { ErrorCardData, ErrorItem } from './types'
import { collectReportInputs } from './useErrorReport'

const SERVER_LOGS_NOT_SHARED = 'Server logs are not shared automatically.'

export async function buildErrorReportForHandoff(
  cards: readonly ErrorCardData[],
): Promise<AgentErrorReport> {
  const runtime = cards.flatMap((card) =>
    card.errors
      .filter((error: ErrorItem) => error.isRuntimeError)
      .map((error) => ({ card, error })),
  )
  if (runtime.length === 0) return { status: 'not_needed' }

  const inputs = await collectReportInputs()

  const sections = runtime.flatMap(({ card, error }) => {
    try {
      return [
        generateErrorReport({
          exceptionType: error.exceptionType ?? FALLBACK_EXCEPTION_TYPE,
          exceptionMessage: error.message,
          displayMessage: error.displayMessage,
          traceback: error.details,
          nodeId: card.nodeId,
          nodeType: card.title,
          systemStats: inputs.systemStats,
          serverLogs: SERVER_LOGS_NOT_SHARED,
          workflow: inputs.workflow,
        }),
      ]
    } catch {
      return []
    }
  })

  const failed = runtime.length - sections.length
  if (failed > 0) {
    reportError(new Error('Error report sections unavailable'), {
      surface: 'agent',
      errorType:
        sections.length === 0
          ? 'agent_error_report_unavailable'
          : 'agent_error_report_partial',
      level: 'warning',
      context: { failed, total: runtime.length },
    })
    return { status: 'unavailable' }
  }
  return {
    status: 'ready',
    text: sections.join('\n\n---\n\n'),
  }
}
