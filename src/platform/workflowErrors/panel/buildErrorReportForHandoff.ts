import { generateErrorReport } from '@/utils/errorReportUtil'
import { reportError } from '@comfyorg/telemetry/reportError'

import { FALLBACK_EXCEPTION_TYPE } from './fallbackExceptionType'
import { collectReportInputs } from './useErrorReport'

import type { AgentErrorReport } from '@/platform/workflowErrors/askAgentPort'
import type { ErrorCardData, ErrorItem } from './types'

const SERVER_LOGS_NOT_SHARED = 'Server logs are not shared automatically.'

export async function buildErrorReportForHandoff(
  cards: readonly ErrorCardData[]
): Promise<AgentErrorReport> {
  const runtime = cards.flatMap((card) =>
    card.errors
      .filter((error: ErrorItem) => error.isRuntimeError)
      .map((error) => ({ card, error }))
  )
  if (runtime.length === 0) return { status: 'not_needed' }

  const inputs = await collectReportInputs()

  const sections = runtime.map(({ card, error }) => {
    try {
      return {
        built: true,
        text: generateErrorReport({
          exceptionType: error.exceptionType ?? FALLBACK_EXCEPTION_TYPE,
          exceptionMessage: error.message,
          displayMessage: error.displayMessage,
          traceback: error.details,
          nodeId: card.nodeId,
          nodeType: card.title,
          systemStats: inputs.systemStats,
          serverLogs: SERVER_LOGS_NOT_SHARED,
          workflow: inputs.workflow
        })
      }
    } catch (e) {
      return { built: false, text: unavailableSection(card, e) }
    }
  })

  const failed = sections.filter((section) => !section.built).length
  if (failed > 0) {
    reportError(new Error('Error report sections unavailable'), {
      surface: 'agent',
      errorType:
        failed === sections.length
          ? 'agent_error_report_unavailable'
          : 'agent_error_report_partial',
      level: 'warning',
      context: { failed, total: sections.length }
    })
  }
  if (failed === sections.length) return { status: 'unavailable' }
  return {
    status: 'ready',
    text: sections.map((section) => section.text).join('\n\n---\n\n')
  }
}

function unavailableSection(card: ErrorCardData, cause: unknown): string {
  const node = card.nodeId === undefined ? '' : ` (node ${card.nodeId})`
  const reason = cause instanceof Error ? cause.name : 'unknown error'
  return `## Report unavailable\n\nThe report for ${card.title}${node} could not be generated: ${reason}.`
}
