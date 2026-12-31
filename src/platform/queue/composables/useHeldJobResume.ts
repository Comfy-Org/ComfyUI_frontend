import type { HeldJobsResumeOutcome } from '@comfyorg/api-client/resumeHeldJobs'
import type { BudgetHeldJobNotResumed } from '@comfyorg/ingest-types'
import { chunk, isPlainObject } from 'es-toolkit'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { showOwnerBudgetRefusalDialog } from '@/platform/billing/budgetRefusalDialog'
import {
  reportHeldJobsFailure,
  trackHeldJobsEvent,
} from '@/platform/queue/components/heldJobsTelemetry'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { ownerBudgetRefusal } from '@/platform/workflowErrors/errorCatalog/accountPreconditionRouting'
import { api } from '@/scripts/api'

const CANCEL_BATCH_LIMIT = 100

type ResumeSource = 'row' | 'selected' | 'all'

const RETRY_KEY_BY_REASON: Partial<
  Record<BudgetHeldJobNotResumed['reason'], string>
> = {
  budget_check_unavailable: 'queue.held.checkUnavailable',
  spend_denied: 'queue.held.spendDenied',
  no_free_slot: 'queue.held.noFreeSlot',
  failed: 'queue.held.notMoved',
}

const BUDGET_REFUSAL_KEY_BY_DENIED_REASON: Record<string, string> = {
  workspace_cap_exceeded: 'workspace',
  user_cap_exceeded: 'user',
  api_key_cap_exceeded: 'apiKey',
  deployment_cap_exceeded: 'deployment',
}

const CARD_REASON_ORDER = [
  'budget_exceeded',
  'budget_check_unavailable',
  'spend_denied',
  'no_free_slot',
  'failed',
] as const satisfies readonly BudgetHeldJobNotResumed['reason'][]

const NOT_ON_HOLD_REASONS: ReadonlySet<BudgetHeldJobNotResumed['reason']> =
  new Set(['not_held', 'not_found'])

function budgetResetsAt(stayed: BudgetHeldJobNotResumed): string | undefined {
  const resetsAt = isPlainObject(stayed.budget)
    ? stayed.budget.resets_at
    : undefined
  return typeof resetsAt === 'string' ? resetsAt : undefined
}

function trackResumeOutcome(
  outcome: HeldJobsResumeOutcome,
  source: ResumeSource,
) {
  if (!outcome.ok) {
    reportHeldJobsFailure(
      new Error(`Held jobs resume ${outcome.reason}: ${outcome.status}`),
      'held_jobs_resume_failed',
      { reason: outcome.reason, status: outcome.status },
    )
    if (!outcome.resumed.length) return
  }
  trackHeldJobsEvent({
    operation: 'held_jobs',
    stage: 'resumed',
    outcome: 'success',
    source,
    resumed_count: outcome.resumed.length,
    not_resumed_count: outcome.not_resumed.length,
  })
}

/** Resumes and cancels budget-held jobs from the job queue, then refreshes it. */
export function useHeldJobResume() {
  const { t, locale } = useI18n()
  const toast = useToast()
  const queueStore = useQueueStore()
  const { wrapWithErrorHandlingAsync, toastErrorHandler } = useErrorHandling()
  const savedResult = ref<{
    resumed: number
    heldIds: string[]
    notResumed: BudgetHeldJobNotResumed[]
  } | null>(null)
  const lastResult = computed(() => {
    if (!savedResult.value) return null
    const heldNow = new Set(queueStore.heldTasks.map((task) => task.jobId))
    return {
      resumed: savedResult.value.resumed,
      stillHeld: savedResult.value.heldIds.filter((id) => heldNow.has(id))
        .length,
      reasons: stillHeldReasons(
        savedResult.value.notResumed.filter(({ job_id }) =>
          heldNow.has(job_id),
        ),
      ),
    }
  })

  function clearResult() {
    savedResult.value = null
  }

  function budgetRefusalSentence(stayed: BudgetHeldJobNotResumed) {
    const scope =
      stayed.denied_reason &&
      BUDGET_REFUSAL_KEY_BY_DENIED_REASON[stayed.denied_reason]
    if (!scope) return undefined
    const base = `subscription.plansLink.budgetRefused.${scope}`
    const resetsAt = budgetResetsAt(stayed)
    if (scope === 'deployment') return t(base)
    if (!resetsAt) return t(`${base}NoDate`)
    const resetDate = new Date(resetsAt).toLocaleDateString(locale.value, {
      month: 'short',
      day: 'numeric',
    })
    return t(base, { resetDate })
  }

  function stillHeldReasons(notResumed: BudgetHeldJobNotResumed[]) {
    const held = new Set(notResumed.map(({ reason }) => reason))
    return CARD_REASON_ORDER.filter((reason) => held.has(reason)).flatMap(
      (reason) => {
        const key =
          reason === 'budget_exceeded'
            ? 'queue.heldBudgetUsedUp'
            : RETRY_KEY_BY_REASON[reason]
        return key ? [t(key)] : []
      },
    )
  }

  function refreshReasons(
    jobIds: string[],
    notResumed: BudgetHeldJobNotResumed[],
  ) {
    if (!savedResult.value) return
    const inResult = new Set(savedResult.value.heldIds)
    const retried = new Set(jobIds.filter((id) => inResult.has(id)))
    savedResult.value = {
      ...savedResult.value,
      notResumed: [
        ...savedResult.value.notResumed.filter(
          ({ job_id }) => !retried.has(job_id),
        ),
        ...notResumed.filter(({ job_id }) => retried.has(job_id)),
      ],
    }
  }

  function refusalDescription(
    notResumed: BudgetHeldJobNotResumed[],
    capRefusal: BudgetHeldJobNotResumed | undefined,
  ) {
    if (capRefusal) return budgetRefusalSentence(capRefusal)
    const retryKey = notResumed
      .map(({ reason }) => RETRY_KEY_BY_REASON[reason])
      .find(Boolean)
    return retryKey && t(retryKey)
  }

  function showRefusal(notResumed: BudgetHeldJobNotResumed[]) {
    const capRefusal = notResumed.find(
      ({ reason }) => reason === 'budget_exceeded',
    )
    const ownerRefusal =
      capRefusal &&
      ownerBudgetRefusal({
        error_type: capRefusal.reason,
        denied_reason: capRefusal.denied_reason,
        budget: capRefusal.budget,
      })
    if (ownerRefusal) {
      showOwnerBudgetRefusalDialog(ownerRefusal, { heldJob: true })
      return
    }
    const description = refusalDescription(notResumed, capRefusal)
    if (description) {
      toast.warning(t('queue.held.stillOnHold'), { description })
    }
  }

  const resumeJobs = wrapWithErrorHandlingAsync(
    async (jobIds: string[], source: ResumeSource) => {
      if (!jobIds.length) return
      const outcome = await api.resumeHeldJobs(jobIds)
      await queueStore.update()
      trackResumeOutcome(outcome, source)
      if (outcome.resumed.length) {
        const leftHold = new Set([
          ...outcome.resumed,
          ...outcome.not_resumed
            .filter(({ reason }) => NOT_ON_HOLD_REASONS.has(reason))
            .map(({ job_id }) => job_id),
        ])
        savedResult.value = {
          resumed: outcome.resumed.length,
          heldIds: jobIds.filter((id) => !leftHold.has(id)),
          notResumed: outcome.not_resumed,
        }
        if (!outcome.ok) toast.error(t('queue.held.notMoved'))
      } else {
        refreshReasons(jobIds, outcome.not_resumed)
        if (!outcome.ok) toast.error(t('queue.held.resumeFailed'))
        else showRefusal(outcome.not_resumed)
      }
      return outcome
    },
  )

  const cancelBatch = wrapWithErrorHandlingAsync(
    async (jobIds: string[]) => {
      const response = await api.cancelJobs(jobIds)
      return { jobIds, confirmedCount: response?.cancelled.length ?? 0 }
    },
    (error) => {
      reportHeldJobsFailure(error, 'held_jobs_cancel_failed')
      toastErrorHandler(error)
    },
  )

  async function cancelJobs(jobIds: string[]): Promise<string[]> {
    const settled: string[] = []
    let confirmedCount = 0
    for (const batch of chunk(jobIds, CANCEL_BATCH_LIMIT)) {
      const result = await cancelBatch(batch)
      if (!result) continue
      settled.push(...result.jobIds)
      confirmedCount += result.confirmedCount
    }
    await queueStore.update()
    if (confirmedCount) {
      trackHeldJobsEvent({
        operation: 'held_jobs',
        stage: 'cancelled',
        outcome: 'success',
        source: 'selected',
        job_count: confirmedCount,
      })
    }
    return settled
  }

  return { resumeJobs, cancelJobs, lastResult, clearResult }
}
