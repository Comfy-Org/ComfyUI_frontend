import { render } from '@testing-library/vue'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { defineComponent } from 'vue'
import { createI18n } from 'vue-i18n'

import type { HeldJobsResumeOutcome } from '@comfyorg/api-client/resumeHeldJobs'
import { setTelemetryRegistry } from '@comfyorg/telemetry'
import { TelemetryRegistry } from '@comfyorg/telemetry/TelemetryRegistry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { showOwnerBudgetRefusalDialog } from '@/platform/billing/budgetRefusalDialog'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { api } from '@/scripts/api'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import { useQueueStore } from '@/platform/queue/stores/queueStore'

import { useHeldJobResume } from './useHeldJobResume'

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: true,
}))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@/platform/billing/budgetRefusalDialog'))

function recordBillingEvents() {
  const trackBillingEvent = vi.fn()
  const registry = new TelemetryRegistry()
  registry.registerProvider({ trackBillingEvent })
  setTelemetryRegistry(registry)
  onTestFinished(() => setTelemetryRegistry(null))
  return trackBillingEvent
}

function setupComposable() {
  let result!: ReturnType<typeof useHeldJobResume>
  const Host = defineComponent({
    setup() {
      result = useHeldJobResume()
      return () => null
    },
  })
  render(Host, {
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: 'en',
          messages: { en: enMessages },
        }),
      ],
    },
  })
  return result
}

function holdInQueue(jobIds: string[]) {
  useQueueStore().heldTasks = jobIds.map(
    (id) =>
      new TaskItemImpl({
        id,
        status: 'held_budget',
        create_time: 0,
        priority: 0,
      }),
  )
}

describe('useHeldJobResume', () => {
  let resumeHeldJobs: ReturnType<
    typeof vi.fn<(jobIds?: string[]) => Promise<HeldJobsResumeOutcome>>
  >
  let cancelJobsSpy: MockInstance<typeof api.cancelJobs>
  let updateQueue: MockInstance<ReturnType<typeof useQueueStore>['update']>

  beforeEach(() => {
    resumeHeldJobs = vi.fn()
    vi.spyOn(api, 'resumeHeldJobs').mockImplementation(resumeHeldJobs)
    cancelJobsSpy = vi
      .spyOn(api, 'cancelJobs')
      .mockImplementation(async (jobIds) => ({ cancelled: jobIds }))
    updateQueue = vi.spyOn(useQueueStore(), 'update').mockResolvedValue()
  })

  it('resumes the given jobs and refreshes the queue without a toast when all moved', async () => {
    resumeHeldJobs.mockResolvedValue({
      ok: true,
      resumed: ['held-1'],
      not_resumed: [],
    })
    const { resumeJobs } = setupComposable()

    await resumeJobs(['held-1'], 'row')

    expect(resumeHeldJobs).toHaveBeenCalledWith(['held-1'])
    expect(updateQueue).toHaveBeenCalled()
    expect(useToast().toasts).toEqual([])
  })

  it('reports a mixed result instead of the refusal when some jobs moved', async () => {
    resumeHeldJobs.mockResolvedValue({
      ok: true,
      resumed: ['held-1', 'held-2'],
      not_resumed: [
        {
          job_id: 'held-3',
          reason: 'budget_exceeded',
          denied_reason: 'workspace_cap_exceeded',
        },
      ],
    })
    updateQueue.mockImplementation(async () => holdInQueue(['held-3']))
    const { resumeJobs, lastResult } = setupComposable()

    await resumeJobs(['held-1', 'held-2', 'held-3'], 'row')

    expect(lastResult.value).toEqual({
      resumed: 2,
      stillHeld: 1,
      reasons: ['Budget used up'],
    })
    expect(useToast().toasts).toEqual([])
  })

  it('gives each reason the server held jobs for once, in a fixed order, after a partial resume', async () => {
    resumeHeldJobs.mockResolvedValue({
      ok: true,
      resumed: ['held-1'],
      not_resumed: [
        { job_id: 'held-2', reason: 'no_free_slot' },
        { job_id: 'held-3', reason: 'spend_denied' },
        {
          job_id: 'held-4',
          reason: 'budget_exceeded',
          denied_reason: 'user_cap_exceeded',
          budget: { scope_kind: 'user', resets_at: '2027-01-01T12:00:00Z' },
        },
      ],
    })
    updateQueue.mockImplementation(async () =>
      holdInQueue(['held-2', 'held-3', 'held-4']),
    )
    const { resumeJobs, lastResult } = setupComposable()

    await resumeJobs(['held-1', 'held-2', 'held-3', 'held-4'], 'all')

    expect(lastResult.value).toEqual({
      resumed: 1,
      stillHeld: 3,
      reasons: [
        'Budget used up',
        "This workspace can't spend credits right now. Check its credits and billing, then resume again.",
        'Too many jobs are running at once. Resume again when a running job finishes.',
      ],
    })
  })

  it("replaces a retried job's reason when a later resume moves none", async () => {
    resumeHeldJobs.mockResolvedValueOnce({
      ok: true,
      resumed: ['held-1'],
      not_resumed: [{ job_id: 'held-2', reason: 'no_free_slot' }],
    })
    updateQueue.mockImplementation(async () => holdInQueue(['held-2']))
    const { resumeJobs, lastResult } = setupComposable()
    await resumeJobs(['held-1', 'held-2'], 'all')

    resumeHeldJobs.mockResolvedValueOnce({
      ok: true,
      resumed: [],
      not_resumed: [
        {
          job_id: 'held-2',
          reason: 'budget_exceeded',
          denied_reason: 'user_cap_exceeded',
        },
      ],
    })
    await resumeJobs(['held-2'], 'all')

    expect(lastResult.value).toEqual({
      resumed: 1,
      stillHeld: 1,
      reasons: ['Budget used up'],
    })
  })

  it('drops the reason of a job that left hold after a partial resume', async () => {
    resumeHeldJobs.mockResolvedValue({
      ok: true,
      resumed: ['held-1'],
      not_resumed: [
        { job_id: 'held-2', reason: 'no_free_slot' },
        {
          job_id: 'held-3',
          reason: 'budget_exceeded',
          denied_reason: 'user_cap_exceeded',
        },
      ],
    })
    updateQueue.mockImplementation(async () =>
      holdInQueue(['held-2', 'held-3']),
    )
    const { resumeJobs, cancelJobs, lastResult } = setupComposable()
    await resumeJobs(['held-1', 'held-2', 'held-3'], 'all')

    updateQueue.mockImplementation(async () => holdInQueue(['held-2']))
    await cancelJobs(['held-3'])

    expect(lastResult.value).toEqual({
      resumed: 1,
      stillHeld: 1,
      reasons: [
        'Too many jobs are running at once. Resume again when a running job finishes.',
      ],
    })
  })

  it('keeps the reason of a job outside the result off the card', async () => {
    resumeHeldJobs.mockResolvedValueOnce({
      ok: true,
      resumed: ['held-1'],
      not_resumed: [{ job_id: 'held-2', reason: 'no_free_slot' }],
    })
    updateQueue.mockImplementation(async () =>
      holdInQueue(['held-2', 'held-3']),
    )
    const { resumeJobs, lastResult } = setupComposable()
    await resumeJobs(['held-1', 'held-2'], 'selected')

    resumeHeldJobs.mockResolvedValueOnce({
      ok: true,
      resumed: [],
      not_resumed: [
        {
          job_id: 'held-3',
          reason: 'budget_exceeded',
          denied_reason: 'user_cap_exceeded',
        },
      ],
    })
    await resumeJobs(['held-3'], 'row')

    expect(lastResult.value).toEqual({
      resumed: 1,
      stillHeld: 1,
      reasons: [
        'Too many jobs are running at once. Resume again when a running job finishes.',
      ],
    })
  })

  it("replaces a retried job's reason from a failed retry that moves none", async () => {
    resumeHeldJobs.mockResolvedValueOnce({
      ok: true,
      resumed: ['held-1'],
      not_resumed: [{ job_id: 'held-2', reason: 'no_free_slot' }],
    })
    updateQueue.mockImplementation(async () => holdInQueue(['held-2']))
    const { resumeJobs, lastResult } = setupComposable()
    await resumeJobs(['held-1', 'held-2'], 'all')

    resumeHeldJobs.mockResolvedValueOnce({
      ok: false,
      reason: 'rejected',
      status: 503,
      resumed: [],
      not_resumed: [
        {
          job_id: 'held-2',
          reason: 'budget_exceeded',
          denied_reason: 'user_cap_exceeded',
        },
      ],
    })
    await resumeJobs(['held-2'], 'all')

    expect(lastResult.value).toEqual({
      resumed: 1,
      stillHeld: 1,
      reasons: ['Budget used up'],
    })
  })

  it('stops counting a job as on hold once it is cancelled after a partial resume', async () => {
    resumeHeldJobs.mockResolvedValue({
      ok: true,
      resumed: ['held-1'],
      not_resumed: [{ job_id: 'held-2', reason: 'no_free_slot' }],
    })
    updateQueue.mockImplementation(async () => holdInQueue(['held-2']))
    const { resumeJobs, cancelJobs, lastResult } = setupComposable()

    await resumeJobs(['held-1', 'held-2'], 'row')
    expect(lastResult.value).toEqual({
      resumed: 1,
      stillHeld: 1,
      reasons: [
        'Too many jobs are running at once. Resume again when a running job finishes.',
      ],
    })

    updateQueue.mockImplementation(async () => holdInQueue([]))
    await cancelJobs(['held-2'])

    expect(lastResult.value).toEqual({
      resumed: 1,
      stillHeld: 0,
      reasons: [],
    })
  })

  it.for(['not_held', 'not_found'] as const)(
    'does not report a %s job as still on hold',
    async (reason) => {
      resumeHeldJobs.mockResolvedValue({
        ok: true,
        resumed: ['held-1'],
        not_resumed: [{ job_id: 'held-2', reason }],
      })
      updateQueue.mockImplementation(async () => holdInQueue(['held-2']))
      const { resumeJobs, lastResult } = setupComposable()

      await resumeJobs(['held-1', 'held-2'], 'row')

      expect(lastResult.value).toEqual({
        resumed: 1,
        stillHeld: 0,
        reasons: [],
      })
    },
  )

  it('forgets the result once cleared', async () => {
    resumeHeldJobs.mockResolvedValue({
      ok: true,
      resumed: ['held-1'],
      not_resumed: [],
    })
    const { resumeJobs, clearResult, lastResult } = setupComposable()

    await resumeJobs(['held-1'], 'row')
    clearResult()

    expect(lastResult.value).toBeNull()
  })

  it('shows the budget refusal sentence when a cap still holds the job', async () => {
    resumeHeldJobs.mockResolvedValue({
      ok: true,
      resumed: [],
      not_resumed: [
        {
          job_id: 'held-1',
          reason: 'budget_exceeded',
          denied_reason: 'workspace_cap_exceeded',
          budget: {
            scope_kind: 'workspace',
            resets_at: '2027-01-01T12:00:00Z',
          },
        },
      ],
    })
    const { resumeJobs } = setupComposable()

    await resumeJobs(['held-1'], 'row')

    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'warning',
        title: 'Jobs are still on hold',
        description:
          'This workspace has used its budget for this month. You can run again on Jan 1, or contact a workspace owner to raise it.',
      }),
    ])
  })

  it('opens the owner refusal with Raise budget when the budget carries its amounts', async () => {
    resumeHeldJobs.mockResolvedValue({
      ok: true,
      resumed: [],
      not_resumed: [
        {
          job_id: 'held-1',
          reason: 'budget_exceeded',
          denied_reason: 'workspace_cap_exceeded',
          budget: {
            scope_kind: 'workspace',
            spent_credits: 5000,
            limit_credits: 5000,
            resets_at: '2027-01-01T12:00:00Z',
          },
        },
      ],
    })
    const { resumeJobs } = setupComposable()

    await resumeJobs(['held-1'], 'row')

    expect(showOwnerBudgetRefusalDialog).toHaveBeenCalledWith(
      {
        reason: 'workspace_cap_exceeded',
        cap: 'workspace',
        scopeKind: 'workspace',
        spentCredits: 5000,
        limitCredits: 5000,
        resetsAt: '2027-01-01T12:00:00Z',
        otherBudgets: [],
      },
      { heldJob: true },
    )
    expect(useToast().toasts).toEqual([])
  })

  it('uses the sentence without a date when the budget names no reset', async () => {
    resumeHeldJobs.mockResolvedValue({
      ok: true,
      resumed: [],
      not_resumed: [
        {
          job_id: 'held-1',
          reason: 'budget_exceeded',
          denied_reason: 'user_cap_exceeded',
        },
      ],
    })
    const { resumeJobs } = setupComposable()

    await resumeJobs(['held-1'], 'row')

    expect(useToast().toasts[0]?.description).toBe(
      "You've used your budget in this workspace for this month. Contact a workspace owner to raise it.",
    )
  })

  it('asks to try again when budgets could not be checked', async () => {
    resumeHeldJobs.mockResolvedValue({
      ok: true,
      resumed: [],
      not_resumed: [{ job_id: 'held-1', reason: 'budget_check_unavailable' }],
    })
    const { resumeJobs } = setupComposable()

    await resumeJobs(['held-1'], 'row')

    expect(useToast().toasts[0]?.description).toBe(
      "Budgets couldn't be checked. Try again in a moment.",
    )
  })

  it.for([
    {
      reason: 'spend_denied',
      description:
        "This workspace can't spend credits right now. Check its credits and billing, then resume again.",
    },
    {
      reason: 'no_free_slot',
      description:
        'Too many jobs are running at once. Resume again when a running job finishes.',
    },
    {
      reason: 'failed',
      description: "Some jobs couldn't be resumed. Try again in a moment.",
    },
  ] as const)(
    'explains a $reason refusal that leaves the job on hold',
    async ({ reason, description }) => {
      resumeHeldJobs.mockResolvedValue({
        ok: true,
        resumed: [],
        not_resumed: [{ job_id: 'held-1', reason }],
      })
      const { resumeJobs } = setupComposable()

      await resumeJobs(['held-1'], 'row')

      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          kind: 'warning',
          title: 'Jobs are still on hold',
          description,
        }),
      ])
    },
  )

  it('reports the jobs that resumed when a later batch fails', async () => {
    resumeHeldJobs.mockResolvedValue({
      ok: false,
      reason: 'rejected',
      status: 503,
      resumed: ['held-1', 'held-2'],
      not_resumed: [],
    })
    updateQueue.mockImplementation(async () => holdInQueue(['held-3']))
    const { resumeJobs, lastResult } = setupComposable()

    await resumeJobs(['held-1', 'held-2', 'held-3'], 'selected')

    expect(lastResult.value).toEqual({ resumed: 2, stillHeld: 1, reasons: [] })
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        title: "Some jobs couldn't be resumed. Try again in a moment.",
      }),
    ])
  })

  it('tells the user when the server refuses the resume', async () => {
    resumeHeldJobs.mockResolvedValue({
      ok: false,
      reason: 'rejected',
      status: 500,
      resumed: [],
      not_resumed: [],
    })
    const { resumeJobs } = setupComposable()

    await resumeJobs(['held-1'], 'row')

    expect(updateQueue).toHaveBeenCalled()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        title: "Couldn't resume jobs. Try again in a moment.",
      }),
    ])
  })

  it('cancels the given jobs and refreshes the queue', async () => {
    const { cancelJobs } = setupComposable()

    const canceled = await cancelJobs(['held-1', 'held-2'])

    expect(cancelJobsSpy).toHaveBeenCalledWith(['held-1', 'held-2'])
    expect(canceled).toEqual(['held-1', 'held-2'])
    expect(updateQueue).toHaveBeenCalled()
  })

  it('cancels more than 100 jobs in requests of at most 100 ids', async () => {
    const jobIds = Array.from({ length: 101 }, (_, i) => `held-${i}`)
    const { cancelJobs } = setupComposable()

    const canceled = await cancelJobs(jobIds)

    expect(cancelJobsSpy.mock.calls).toEqual([
      [jobIds.slice(0, 100)],
      [jobIds.slice(100)],
    ])
    expect(canceled).toEqual(jobIds)
  })

  it('reports only the batches the server accepted as cancelled', async () => {
    const jobIds = Array.from({ length: 101 }, (_, i) => `held-${i}`)
    cancelJobsSpy
      .mockRejectedValueOnce(new Error('Failed to cancel jobs: 400'))
      .mockResolvedValueOnce({ cancelled: ['held-100'] })
    const { cancelJobs } = setupComposable()

    const canceled = await cancelJobs(jobIds)

    expect(canceled).toEqual(['held-100'])
    expect(updateQueue).toHaveBeenCalled()
  })

  describe('telemetry', () => {
    beforeEach(() => {
      vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled = true
    })

    it.for(['row', 'selected', 'all'] as const)(
      'reports a resume from %s with what the server resumed and left held',
      async (source) => {
        resumeHeldJobs.mockResolvedValue({
          ok: true,
          resumed: ['held-1', 'held-2'],
          not_resumed: [{ job_id: 'held-3', reason: 'no_free_slot' }],
        })
        const trackBillingEvent = recordBillingEvents()
        const { resumeJobs } = setupComposable()

        await resumeJobs(['held-1', 'held-2', 'held-3'], source)

        expect(trackBillingEvent).toHaveBeenCalledExactlyOnceWith({
          operation: 'held_jobs',
          stage: 'resumed',
          outcome: 'success',
          source,
          resumed_count: 2,
          not_resumed_count: 1,
        })
      },
    )

    it('reports a refused resume as an error, not a resume', async () => {
      resumeHeldJobs.mockResolvedValue({
        ok: false,
        reason: 'rejected',
        status: 503,
        resumed: [],
        not_resumed: [],
      })
      const trackBillingEvent = recordBillingEvents()
      const { resumeJobs } = setupComposable()

      await resumeJobs(['held-1'], 'row')

      expect(trackBillingEvent).not.toHaveBeenCalled()
      expect(reportError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          message: 'Held jobs resume rejected: 503',
        }),
        {
          errorType: 'held_jobs_resume_failed',
          surface: 'billing',
          tags: { reason: 'rejected', status: 503 },
        },
      )
    })

    it('counts the jobs earlier batches resumed when a later batch fails', async () => {
      resumeHeldJobs.mockResolvedValue({
        ok: false,
        reason: 'rejected',
        status: 503,
        resumed: ['held-1', 'held-2'],
        not_resumed: [{ job_id: 'held-3', reason: 'no_free_slot' }],
      })
      const trackBillingEvent = recordBillingEvents()
      const { resumeJobs } = setupComposable()

      await resumeJobs(['held-1', 'held-2', 'held-3', 'held-4'], 'all')

      expect(trackBillingEvent).toHaveBeenCalledExactlyOnceWith({
        operation: 'held_jobs',
        stage: 'resumed',
        outcome: 'success',
        source: 'all',
        resumed_count: 2,
        not_resumed_count: 1,
      })
      expect(reportError).toHaveBeenCalledOnce()
    })

    it('reports nothing when there is nothing to resume', async () => {
      const trackBillingEvent = recordBillingEvents()
      const { resumeJobs } = setupComposable()

      await resumeJobs([], 'selected')

      expect(trackBillingEvent).not.toHaveBeenCalled()
    })

    it('reports the selected cancel with only the jobs the server cancelled, and the failed batch as an error', async () => {
      const jobIds = Array.from({ length: 101 }, (_, i) => `held-${i}`)
      const refusal = new Error('Failed to cancel jobs: 400')
      cancelJobsSpy
        .mockRejectedValueOnce(refusal)
        .mockResolvedValueOnce({ cancelled: ['held-100'] })
      const trackBillingEvent = recordBillingEvents()
      const { cancelJobs } = setupComposable()

      await cancelJobs(jobIds)

      expect(trackBillingEvent).toHaveBeenCalledExactlyOnceWith({
        operation: 'held_jobs',
        stage: 'cancelled',
        outcome: 'success',
        source: 'selected',
        job_count: 1,
      })
      expect(reportError).toHaveBeenCalledExactlyOnceWith(refusal, {
        errorType: 'held_jobs_cancel_failed',
        surface: 'billing',
        tags: undefined,
      })
    })

    it('reports no cancel when the server cancelled none', async () => {
      cancelJobsSpy.mockRejectedValue(new Error('Failed to cancel jobs: 400'))
      const trackBillingEvent = recordBillingEvents()
      const { cancelJobs } = setupComposable()

      await cancelJobs(['held-1'])

      expect(trackBillingEvent).not.toHaveBeenCalled()
    })

    it('counts only the jobs the server confirmed cancelled', async () => {
      cancelJobsSpy.mockResolvedValueOnce({ cancelled: ['held-2'] })
      const trackBillingEvent = recordBillingEvents()
      const { cancelJobs } = setupComposable()

      const settled = await cancelJobs(['held-1', 'held-2', 'held-3'])

      expect(settled).toEqual(['held-1', 'held-2', 'held-3'])
      expect(trackBillingEvent).toHaveBeenCalledExactlyOnceWith({
        operation: 'held_jobs',
        stage: 'cancelled',
        outcome: 'success',
        source: 'selected',
        job_count: 1,
      })
    })

    it.for<[string, Awaited<ReturnType<typeof api.cancelJobs>>]>([
      ['confirmed no cancellations', { cancelled: [] }],
      ['sent a body that is not a cancel response', undefined],
    ])('reports no cancel when the server %s', async ([, response]) => {
      cancelJobsSpy.mockResolvedValueOnce(response)
      const trackBillingEvent = recordBillingEvents()
      const { cancelJobs } = setupComposable()

      const settled = await cancelJobs(['held-1'])

      expect(settled).toEqual(['held-1'])
      expect(updateQueue).toHaveBeenCalled()
      expect(trackBillingEvent).not.toHaveBeenCalled()
      expect(reportError).not.toHaveBeenCalled()
    })

    it('does not count a repeated cancel of jobs the server already cancelled', async () => {
      cancelJobsSpy
        .mockResolvedValueOnce({ cancelled: ['held-1', 'held-2'] })
        .mockResolvedValueOnce({ cancelled: [] })
      const trackBillingEvent = recordBillingEvents()
      const { cancelJobs } = setupComposable()

      await cancelJobs(['held-1', 'held-2'])
      await cancelJobs(['held-1', 'held-2'])

      expect(trackBillingEvent).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ stage: 'cancelled', job_count: 2 }),
      )
    })

    it('sends no event and no error with budget hard caps off', async () => {
      vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled = false
      resumeHeldJobs
        .mockResolvedValueOnce({
          ok: true,
          resumed: ['held-1'],
          not_resumed: [],
        })
        .mockResolvedValueOnce({
          ok: false,
          reason: 'malformed',
          status: 200,
          resumed: [],
          not_resumed: [],
        })
      cancelJobsSpy
        .mockResolvedValueOnce({ cancelled: ['held-3'] })
        .mockRejectedValueOnce(new Error('Failed to cancel jobs: 400'))
      const trackBillingEvent = recordBillingEvents()
      const { resumeJobs, cancelJobs } = setupComposable()

      await resumeJobs(['held-1'], 'all')
      await resumeJobs(['held-2'], 'row')
      await cancelJobs(['held-3'])
      await cancelJobs(['held-4'])

      expect(trackBillingEvent).not.toHaveBeenCalled()
      expect(reportError).not.toHaveBeenCalled()
    })
  })
})
