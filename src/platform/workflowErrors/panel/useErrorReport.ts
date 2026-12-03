import { computed, reactive, toValue, watch } from 'vue'

import type { MaybeRefOrGetter } from 'vue'

import { until } from '@vueuse/core'

import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import { useSystemStatsStore } from '@/stores/systemStatsStore'
import { createCancelToken } from '@/utils/createCancelToken'
import { generateErrorReport } from '@/utils/errorReportUtil'
import { reportError } from '@comfyorg/telemetry/reportError'

import type { ISerialisedGraph } from '@/lib/litegraph/src/litegraph'
import type { SystemStats } from '@comfyorg/api-client/types'

import { FALLBACK_EXCEPTION_TYPE } from './fallbackExceptionType'
import type { ErrorCardData } from './types'

/**
 * Inputs a diagnostic report needs beyond the error itself. Both are nullable because the
 * report tolerates a missing system-stats fetch or an unserializable graph.
 */
export interface SharedReportInputs {
  systemStats: SystemStats | null
  workflow: ISerialisedGraph | null
}

/**
 * Gathers the system stats and serialized workflow a report needs, returning whatever could be
 * collected. The workflow is serialized before the first await so it matches the workflow that
 * was active when the errors were read. Server logs are deliberately not included: they are
 * opt-in for anything uploaded (ADR-AGENT-ERRORS-0059).
 */
export async function collectReportInputs(): Promise<SharedReportInputs> {
  const workflow = (() => {
    try {
      return useApp().rootGraph.serialize()
    } catch {
      reportMissingInput('workflow')
      return null
    }
  })()

  const systemStatsStore = useSystemStatsStore()
  if (!systemStatsStore.systemStats) {
    if (systemStatsStore.isLoading) {
      await until(() => systemStatsStore.isLoading).toBe(false)
    } else {
      try {
        await systemStatsStore.refetchSystemStats()
      } catch {
        reportMissingInput('system_stats')
      }
    }
  }

  return { systemStats: systemStatsStore.systemStats, workflow }
}

type ReportInput = 'workflow' | 'system_stats' | 'server_logs'

function reportMissingInput(input: ReportInput): void {
  reportError(new Error(`Error report input unavailable: ${input}`), {
    surface: 'platform',
    errorType: `error_report_${input}_unavailable`,
    level: 'warning',
    sentryMode: 'once_per_page'
  })
}

function fetchServerLogs(): Promise<string> {
  return api.getLogs().catch(() => {
    reportMissingInput('server_logs')
    return 'Failed to retrieve server logs'
  })
}

export function useErrorReport(cardSource: MaybeRefOrGetter<ErrorCardData>) {
  const enrichedDetails = reactive<Partial<Record<number, string>>>({})

  const displayedDetailsMap = computed(() => {
    const card = toValue(cardSource)
    return Object.fromEntries(
      card.errors.map((error, idx) => [
        idx,
        enrichedDetails[idx] ?? error.displayDetails ?? error.details
      ])
    )
  })

  watch(
    () => toValue(cardSource),
    async (card, _, onCleanup) => {
      const { cancel, isCancelled } = createCancelToken()
      onCleanup(cancel)

      for (const key of Object.keys(enrichedDetails)) {
        delete enrichedDetails[key as unknown as number]
      }

      const runtimeErrors = card.errors
        .map((error, idx) => ({ error, idx }))
        .filter(({ error }) => error.isRuntimeError)

      if (runtimeErrors.length === 0) return

      const { systemStats, workflow } = await collectReportInputs()
      const logs = await fetchServerLogs()
      if (isCancelled()) return

      for (const { error, idx } of runtimeErrors) {
        try {
          const report = generateErrorReport({
            exceptionType: error.exceptionType ?? FALLBACK_EXCEPTION_TYPE,
            exceptionMessage: error.message,
            displayMessage: error.displayMessage,
            traceback: error.details,
            nodeId: card.nodeId,
            nodeType: card.title,
            systemStats,
            serverLogs: logs,
            workflow
          })
          enrichedDetails[idx] = report
        } catch (e) {
          console.warn('Failed to generate error report:', e)
        }
      }
    },
    { immediate: true }
  )

  return { displayedDetailsMap }
}
