import type { BudgetHeldJobNotResumed } from '@comfyorg/ingest-types'
import { chunk, isPlainObject } from 'es-toolkit'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { api } from '@/scripts/api'
import { useQueueStore } from '@/platform/queue/stores/queueStore'

const CANCEL_BATCH_LIMIT = 100

const RETRY_KEY_BY_REASON: Partial<
  Record<BudgetHeldJobNotResumed['reason'], string>
> = {
  budget_check_unavailable: 'queue.held.checkUnavailable',
  spend_denied: 'queue.held.spendDenied',
  no_free_slot: 'queue.held.noFreeSlot',
  failed: 'queue.held.notMoved'
}

const BUDGET_REFUSAL_KEY_BY_DENIED_REASON: Record<string, string> = {
  workspace_cap_exceeded: 'workspace',
  user_cap_exceeded: 'user',
  api_key_cap_exceeded: 'apiKey',
  deployment_cap_exceeded: 'deployment'
}

const NOT_ON_HOLD_REASONS: ReadonlySet<BudgetHeldJobNotResumed['reason']> =
  new Set(['not_held', 'not_found'])

function budgetResetsAt(stayed: BudgetHeldJobNotResumed): string | undefined {
  const resetsAt = isPlainObject(stayed.budget)
    ? stayed.budget.resets_at
    : undefined
  return typeof resetsAt === 'string' ? resetsAt : undefined
}

/** Resumes and cancels budget-held jobs from the job queue, then refreshes it. */
export function useHeldJobResume() {
  const { t, locale } = useI18n()
  const toast = useToast()
  const queueStore = useQueueStore()
  const { wrapWithErrorHandlingAsync } = useErrorHandling()
  const savedResult = ref<{ resumed: number; heldIds: string[] } | null>(null)
  const lastResult = computed(() => {
    if (!savedResult.value) return null
    const heldNow = new Set(queueStore.heldTasks.map((task) => task.jobId))
    return {
      resumed: savedResult.value.resumed,
      stillHeld: savedResult.value.heldIds.filter((id) => heldNow.has(id))
        .length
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
      day: 'numeric'
    })
    return t(base, { resetDate })
  }

  function refusalDescription(notResumed: BudgetHeldJobNotResumed[]) {
    const capRefusal = notResumed.find(
      ({ reason }) => reason === 'budget_exceeded'
    )
    if (capRefusal) return budgetRefusalSentence(capRefusal)
    const retryKey = notResumed
      .map(({ reason }) => RETRY_KEY_BY_REASON[reason])
      .find(Boolean)
    return retryKey && t(retryKey)
  }

  function showRefusal(notResumed: BudgetHeldJobNotResumed[]) {
    const description = refusalDescription(notResumed)
    if (description) {
      toast.warning(t('queue.held.stillOnHold'), { description })
    }
  }

  const resumeJobs = wrapWithErrorHandlingAsync(async (jobIds: string[]) => {
    if (!jobIds.length) return
    const outcome = await api.resumeHeldJobs(jobIds)
    await queueStore.update()
    if (outcome.resumed.length) {
      const leftHold = new Set([
        ...outcome.resumed,
        ...outcome.not_resumed
          .filter(({ reason }) => NOT_ON_HOLD_REASONS.has(reason))
          .map(({ job_id }) => job_id)
      ])
      savedResult.value = {
        resumed: outcome.resumed.length,
        heldIds: jobIds.filter((id) => !leftHold.has(id))
      }
      if (!outcome.ok) toast.error(t('queue.held.notMoved'))
    } else if (!outcome.ok) toast.error(t('queue.held.resumeFailed'))
    else showRefusal(outcome.not_resumed)
    return outcome
  })

  const cancelBatch = wrapWithErrorHandlingAsync(async (jobIds: string[]) => {
    await api.cancelJobs(jobIds)
    return jobIds
  })

  async function cancelJobs(jobIds: string[]): Promise<string[]> {
    const cancelled: string[] = []
    for (const batch of chunk(jobIds, CANCEL_BATCH_LIMIT)) {
      cancelled.push(...((await cancelBatch(batch)) ?? []))
    }
    await queueStore.update()
    return cancelled
  }

  return { resumeJobs, cancelJobs, lastResult, clearResult }
}
