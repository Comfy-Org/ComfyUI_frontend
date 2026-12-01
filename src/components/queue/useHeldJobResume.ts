import type { BudgetHeldJobNotResumed } from '@comfyorg/ingest-types'
import { isPlainObject } from 'es-toolkit'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { api } from '@/scripts/api'
import { useQueueStore } from '@/stores/queueStore'

const BUDGET_REFUSAL_KEY_BY_DENIED_REASON: Record<string, string> = {
  workspace_cap_exceeded: 'workspace',
  user_cap_exceeded: 'user',
  api_key_cap_exceeded: 'apiKey',
  deployment_cap_exceeded: 'deployment'
}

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
  const lastResult = ref<{ resumed: number; stillHeld: number } | null>(null)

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

  function showRefusal(notResumed: BudgetHeldJobNotResumed[]) {
    const capRefusal = notResumed.find(
      ({ reason }) => reason === 'budget_exceeded'
    )
    const description = capRefusal
      ? budgetRefusalSentence(capRefusal)
      : notResumed.some(({ reason }) => reason === 'budget_check_unavailable')
        ? t('queue.held.checkUnavailable')
        : undefined
    if (description) {
      toast.warning(t('queue.held.stillOnHold'), { description })
    }
  }

  const resumeJobs = wrapWithErrorHandlingAsync(async (jobIds: string[]) => {
    if (!jobIds.length) return
    const outcome = await api.resumeHeldJobs(jobIds)
    await queueStore.update()
    if (!outcome.ok) toast.error(t('queue.held.resumeFailed'))
    else if (outcome.resumed.length)
      lastResult.value = {
        resumed: outcome.resumed.length,
        stillHeld: outcome.not_resumed.length
      }
    else showRefusal(outcome.not_resumed)
    return outcome
  })

  const cancelJobs = wrapWithErrorHandlingAsync(async (jobIds: string[]) => {
    await api.cancelJobs(jobIds)
    await queueStore.update()
  })

  return { resumeJobs, cancelJobs, lastResult }
}
