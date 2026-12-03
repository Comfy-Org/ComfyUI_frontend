import { generateErrorReport } from '@/utils/errorReportUtil'

import { collectReportInputs } from './useErrorReport'

import type { ErrorCardData, ErrorItem } from './types'

/** Matches `useErrorReport`: the backend does not always supply an exception type. */
const FALLBACK_EXCEPTION_TYPE = 'Runtime Error'

/**
 * Builds the markdown the agent receives as a file. One section per runtime error, each
 * produced by the same `generateErrorReport` the error panel displays, so the agent and the
 * user are reading the same text (ADR-AGENT-ERRORS-0059).
 *
 * Returns undefined when there is no runtime error, because a missing model or uninstalled
 * pack is fully described by the inline summary: it has no logs and no traceback, so attaching
 * a file there would cost an upload and a chip for nothing the agent did not already have.
 */
export async function buildErrorReportForHandoff(
  cards: readonly ErrorCardData[]
): Promise<string | undefined> {
  const runtime = cards.flatMap((card) =>
    card.errors
      .filter((error: ErrorItem) => error.isRuntimeError)
      .map((error) => ({ card, error }))
  )
  if (runtime.length === 0) return undefined

  // Never bails on partial inputs: `generateErrorReport` accepts a null workflow and null
  // system stats, and a degraded report still carries the logs and traceback the summary drops.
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
          serverLogs: inputs.serverLogs,
          workflow: inputs.workflow
        })
      ]
    } catch (e) {
      console.warn('Failed to generate error report for handoff:', e)
      return []
    }
  })

  if (sections.length === 0) return undefined
  return sections.join('\n\n---\n\n')
}
