import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { setTelemetryRegistry } from '@comfyorg/telemetry'
import { TelemetryRegistry } from '@comfyorg/telemetry/TelemetryRegistry'
import { reportError } from '@comfyorg/telemetry/reportError'

import type { JobListItem } from '@/platform/queue/presentation/queueDisplay'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'

import {
  heldJobsReason,
  reportHeldJobsFailure,
  trackHeldJobsEvent,
} from './heldJobsTelemetry'

const distribution = vi.hoisted(() => ({ isCloud: true }))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
}))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@comfyorg/telemetry/reportError'))

function recordBillingEvents() {
  const trackBillingEvent = vi.fn()
  const registry = new TelemetryRegistry()
  registry.registerProvider({ trackBillingEvent })
  setTelemetryRegistry(registry)
  onTestFinished(() => setTelemetryRegistry(null))
  return trackBillingEvent
}

const tabOpened = {
  operation: 'held_jobs',
  stage: 'tab_opened',
  outcome: 'pending',
} as const

function heldJob(reason?: string): JobListItem {
  return {
    id: 'held-1',
    title: 'On hold',
    meta: '',
    state: 'held',
    taskRef: new TaskItemImpl({
      id: 'held-1',
      status: 'held_budget',
      create_time: 0,
      priority: 0,
      ...(reason && { budget_hold: { reason, can_resume: true } }),
    }),
  }
}

describe('held jobs telemetry gate', () => {
  beforeEach(() => {
    distribution.isCloud = true
    vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled = true
  })

  it('tracks the event and reports the failure on Cloud with budget hard caps on', () => {
    const trackBillingEvent = recordBillingEvents()
    const failure = new Error('Held jobs resume rejected: 500')

    trackHeldJobsEvent(tabOpened)
    reportHeldJobsFailure(failure, 'held_jobs_resume_failed', { status: 500 })

    expect(trackBillingEvent).toHaveBeenCalledExactlyOnceWith(tabOpened)
    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure, {
      errorType: 'held_jobs_resume_failed',
      surface: 'billing',
      tags: { status: 500 },
    })
  })

  it.for([
    ['with budget hard caps off', true, false],
    ['off Cloud', false, true],
  ] as const)('sends nothing %s', ([, isCloud, hardCapsEnabled]) => {
    distribution.isCloud = isCloud
    vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled =
      hardCapsEnabled
    const trackBillingEvent = recordBillingEvents()

    trackHeldJobsEvent(tabOpened)
    reportHeldJobsFailure(new Error('cancel'), 'held_jobs_cancel_failed')

    expect(trackBillingEvent).not.toHaveBeenCalled()
    expect(reportError).not.toHaveBeenCalled()
  })
})

describe('heldJobsReason', () => {
  it.for([
    ['a workspace cap', ['workspace_cap_exceeded'], 'budget_cap'],
    [
      'member and API key caps',
      ['user_cap_exceeded', 'api_key_cap_exceeded'],
      'budget_cap',
    ],
    [
      'a budget check outage',
      ['budget_check_unavailable'],
      'budget_check_unavailable',
    ],
    ['a hold reason it does not know', ['project_cap_exceeded'], 'other'],
    ['no served hold', [undefined], 'other'],
    [
      'a cap and an outage',
      ['workspace_cap_exceeded', 'budget_check_unavailable'],
      'mixed',
    ],
  ] as const)('sums up %s', ([, reasons, expected]) => {
    expect(heldJobsReason(reasons.map(heldJob))).toBe(expected)
  })
})
