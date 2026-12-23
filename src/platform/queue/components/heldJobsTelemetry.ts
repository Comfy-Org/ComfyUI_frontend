import type { BillingTelemetryEvent } from '@comfyorg/account-core/billing'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { isCloud } from '@/platform/distribution/types'
import type { JobListItem } from '@/platform/queue/presentation/queueDisplay'
import { BUDGET_CAP_HOLD_REASONS } from '@/platform/queue/presentation/queueDisplay'

type HeldJobsEvent = Extract<BillingTelemetryEvent, { operation: 'held_jobs' }>
type HoldReason = Extract<HeldJobsEvent, { stage: 'viewed' }>['reason']

function heldJobsTelemetryEnabled() {
  return isCloud && useFeatureFlags().flags.workspaceBudgetsHardCapsEnabled
}

export function trackHeldJobsEvent(event: HeldJobsEvent) {
  if (heldJobsTelemetryEnabled()) useTelemetry()?.trackBillingEvent(event)
}

export function reportHeldJobsFailure(
  error: unknown,
  errorType: 'held_jobs_resume_failed' | 'held_jobs_cancel_failed',
  tags?: Record<string, string | number>,
) {
  if (heldJobsTelemetryEnabled()) {
    reportError(error, { errorType, surface: 'billing', tags })
  }
}

function holdReason(job: JobListItem): HoldReason {
  const reason = job.taskRef?.job.budget_hold?.reason
  if (reason === 'budget_check_unavailable') return reason
  return reason && BUDGET_CAP_HOLD_REASONS.has(reason) ? 'budget_cap' : 'other'
}

export function heldJobsReason(jobs: JobListItem[]): HoldReason {
  const [first = 'other', ...rest] = new Set(jobs.map(holdReason))
  return rest.length ? 'mixed' : first
}
