import { computed, reactive, toValue, watch } from 'vue'

import type { MaybeRefOrGetter } from 'vue'

import { until } from '@vueuse/core'

import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import { useSystemStatsStore } from '@/stores/systemStatsStore'
import { createCancelToken } from '@/utils/createCancelToken'
import { generateErrorReport } from '@/utils/errorReportUtil'

import type { ISerialisedGraph } from '@/lib/litegraph/src/litegraph'
import type { SystemStats } from '@comfyorg/api-client/types'

import type { ErrorCardData } from './types'

/** Fallback exception type for error reports when the backend does not provide one. Not i18n'd: used in diagnostic reports only. */
const FALLBACK_EXCEPTION_TYPE = 'Runtime Error'

/** Inputs a diagnostic report needs beyond the error itself, fetched once per report batch. */
interface SharedReportInputs {
  systemStats: SystemStats
  serverLogs: string
  workflow: ISerialisedGraph
}

/**
 * Gathers the system stats, server logs and serialized workflow a report needs. Returns
 * undefined when any of them is unavailable, because a report missing its logs or workflow is
 * the trimmed payload this is meant to replace.
 *
 * Exported so the agent handoff builds its attached report from the same inputs the panel
 * displays, rather than assembling a second, drifting copy (ADR-AGENT-ERRORS-0059).
 */
export async function collectReportInputs(): Promise<
  SharedReportInputs | undefined
> {
  const systemStatsStore = useSystemStatsStore()
  if (!systemStatsStore.systemStats) {
    if (systemStatsStore.isLoading) {
      await until(() => systemStatsStore.isLoading).toBe(false)
    } else {
      try {
        await systemStatsStore.refetchSystemStats()
      } catch (e) {
        console.warn('Failed to fetch system stats for error report:', e)
        return undefined
      }
    }
  }
  const systemStats = systemStatsStore.systemStats
  if (!systemStats) return undefined

  const serverLogs = await api
    .getLogs()
    .catch(() => 'Failed to retrieve server logs')

  try {
    return { systemStats, serverLogs, workflow: useApp().rootGraph.serialize() }
  } catch (e) {
    console.warn('Failed to serialize workflow for error report:', e)
    return undefined
  }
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

      const inputs = await collectReportInputs()
      if (!inputs || isCancelled()) return
      const { systemStats, serverLogs: logs, workflow } = inputs

      for (const { error, idx } of runtimeErrors) {
        try {
          const report = generateErrorReport({
            exceptionType: error.exceptionType ?? FALLBACK_EXCEPTION_TYPE,
            exceptionMessage: error.message,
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
