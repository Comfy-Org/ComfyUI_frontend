import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { ComfyApi } from '@comfyorg/api-client/ComfyApi'

import type { JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import type { TaskOutput } from '@comfyorg/api-client/executionTypes'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { runImageOutput } from '@/platform/telemetry/runImageOutput'
import * as distribution from '@/platform/distribution/types'
import { api } from '@/scripts/api'
import { useExecutionStore } from '@/stores/executionStore'
import { useJobModelDownloadStore } from '@/platform/queue/stores/jobModelDownloadStore'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import { JobsAuthSuppressedError } from '@comfyorg/api-client/jobs/jobsAuthBackoff'
import {
  useQueuePendingTaskCountStore,
  useQueueStore
} from '@/platform/queue/stores/queueStore'
// Fixture factory for JobListItem
function createJob(
  id: string,
  status: JobListItem['status'],
  createTime: number = Date.now(),
  priority?: number
): JobListItem {
  return {
    id,
    status,
    create_time: createTime,
    update_time: createTime,
    last_state_update: createTime,
    priority: priority ?? createTime
  }
}

function createRunningJob(createTime: number, id: string): JobListItem {
  return createJob(id, 'in_progress', createTime)
}

function createPendingJob(createTime: number, id: string): JobListItem {
  return createJob(id, 'pending', createTime)
}

function createHistoryJob(createTime: number, id: string): JobListItem {
  return createJob(id, 'completed', createTime)
}

const createTaskOutput = (
  nodeId: string = 'node-1',
  images: {
    type?: 'output' | 'input' | 'temp'
    filename?: string
    subfolder?: string
  }[] = []
): TaskOutput => ({
  [nodeId]: {
    images
  }
})

type QueueResponse = { Running: JobListItem[]; Pending: JobListItem[] }
type QueueResolver = (value: QueueResponse) => void

vi.mock(import('@/scripts/api'))
vi.mock(import('@/composables/useFeatureFlags'))

vi.mock(import('@/platform/distribution/types'), { spy: true })

const settle = () => new Promise<void>((resolve) => setTimeout(resolve))

describe('useQueuePendingTaskCountStore', () => {
  it.for([
    { name: 'null status', status: null },
    { name: 'missing execution info', status: {} },
    { name: 'missing queue count', status: { exec_info: {} } }
  ])('preserves the count for $name', ({ status }) => {
    const store = useQueuePendingTaskCountStore()
    store.count = 3

    store.update(new CustomEvent('status', { detail: status }))

    expect(store.count).toBe(3)
  })
})

describe('useQueueStore', () => {
  let store: ReturnType<typeof useQueueStore>

  beforeEach(() => {
    store = useQueueStore()
  })

  it('does not retire another project’s mapping or publish its late queue response', async () => {
    const execution = useExecutionStore()
    let resolveOld!: QueueResolver
    const old = new Promise<QueueResponse>((resolve) => {
      resolveOld = resolve
    })
    setSelectedProjectId('old-project')
    try {
      execution.registerJobWorkflowIdMapping('old-job', 'wf-1')
      vi.mocked(api.getQueue)
        .mockReturnValueOnce(old)
        .mockResolvedValue({ Running: [], Pending: [], complete: true })
      vi.mocked(api.getHistory).mockResolvedValue([])
      const previousUpdate = store.update()
      setSelectedProjectId('new-project')
      const nextUpdate = store.updateFresh()
      resolveOld({ Running: [createRunningJob(1, 'stale-job')], Pending: [] })
      await Promise.all([previousUpdate, nextUpdate])
      expect(store.runningTasks).toEqual([])
      expect(execution.jobIdToWorkflowId.has('old-job')).toBe(true)
      setSelectedProjectId('old-project')
      await store.update()
      expect(execution.jobIdToWorkflowId.has('old-job')).toBe(false)
    } finally {
      setSelectedProjectId(undefined)
    }
  })

  it('keeps a workflow mapping omitted from a truncated active page', async () => {
    const execution = useExecutionStore()
    execution.registerJobWorkflowIdMapping('older-job', 'wf-1')
    vi.mocked(api.getQueue).mockResolvedValue({
      Running: [],
      Pending: Array.from({ length: 200 }, (_, i) =>
        createPendingJob(i + 1, `new-${i}`)
      ),
      complete: false
    })
    vi.mocked(api.getHistory).mockResolvedValue([])

    await store.update()

    expect(execution.jobIdToWorkflowId.get('older-job')).toBe('wf-1')
  })

  describe('initial state', () => {
    it('should have empty state on initialization', () => {
      expect(store.runningTasks).toEqual([])
      expect(store.pendingTasks).toEqual([])
      expect(store.historyTasks).toEqual([])
      expect(store.isLoading).toBe(false)
      expect(store.maxHistoryItems).toBe(64)
    })

    it('should have empty computed tasks', () => {
      expect(store.tasks).toEqual([])
      expect(store.flatTasks).toEqual([])
      expect(store.hasPendingTasks).toBe(false)
      expect(store.lastJobHistoryPriority).toBe(-1)
    })
  })

  describe('update() - basic functionality', () => {
    it('should load running and pending tasks from API', async () => {
      const runningJob = createRunningJob(1, 'run-1')
      const pendingJob1 = createPendingJob(2, 'pend-1')
      const pendingJob2 = createPendingJob(3, 'pend-2')

      // API returns pre-sorted data (newest first)
      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [runningJob],
        Pending: [pendingJob2, pendingJob1] // Pre-sorted by create_time desc
      })
      vi.mocked(api.getHistory).mockResolvedValue([])

      await store.update()

      expect(store.runningTasks).toHaveLength(1)
      expect(store.pendingTasks).toHaveLength(2)
      expect(store.runningTasks[0].jobId).toBe('run-1')
      expect(store.pendingTasks[0].jobId).toBe('pend-2')
      expect(store.pendingTasks[1].jobId).toBe('pend-1')
    })

    it('drops the model download of a job the queue no longer lists', async () => {
      const downloads = useJobModelDownloadStore()
      const download = {
        status: 'downloading',
        name: 'my_style_v2.safetensors',
        dir: 'loras',
        index: 1,
        count: 1,
        bytes_downloaded: 1,
        bytes_total: 2,
        progress: 0.5
      } as const
      api.dispatchCustomEvent('model_download', {
        ...download,
        prompt_id: 'run-1'
      })
      api.dispatchCustomEvent('model_download', {
        ...download,
        prompt_id: 'gone'
      })
      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [createRunningJob(1, 'run-1')],
        Pending: []
      })
      vi.mocked(api.getHistory).mockResolvedValue([])

      await store.update()

      expect(downloads.downloadFor('run-1')).toBeDefined()
      expect(downloads.downloadFor('gone')).toBeUndefined()
    })

    it('should load history tasks from API', async () => {
      const historyJob1 = createHistoryJob(5, 'hist-1')
      const historyJob2 = createHistoryJob(4, 'hist-2')

      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([historyJob1, historyJob2])

      await store.update()

      expect(store.historyTasks).toHaveLength(2)
      expect(store.historyTasks[0].jobId).toBe('hist-1')
      expect(store.historyTasks[1].jobId).toBe('hist-2')
    })

    it('should set loading state correctly', async () => {
      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([])

      expect(store.isLoading).toBe(false)

      const updatePromise = store.update()
      expect(store.isLoading).toBe(true)

      await updatePromise
      expect(store.isLoading).toBe(false)
    })

    it.for([
      { hardCaps: true, heldIds: ['held-1'], heldReads: 1 },
      { hardCaps: false, heldIds: [], heldReads: 0 }
    ])(
      'requests held jobs only when hard caps are on ($hardCaps)',
      async ({ hardCaps, heldIds, heldReads }) => {
        vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled =
          hardCaps
        vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
        vi.mocked(api.getHeldJobs).mockResolvedValue([
          createJob('held-1', 'held_budget')
        ])
        vi.mocked(api.getHistory).mockResolvedValue([])

        await store.update()
        await settle()

        expect(api.getQueue).toHaveBeenCalledWith({
          throwOnError: true,
          includeCompleteness: true
        })
        expect(api.getHeldJobs).toHaveBeenCalledTimes(heldReads)
        expect(store.heldTasks.map((task) => task.jobId)).toEqual(heldIds)
        expect(store.pendingTasks).toHaveLength(0)
      }
    )

    it('applies live jobs while a held read is still pending', async () => {
      vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled = true
      vi.mocked(api.getHeldJobs).mockReturnValue(new Promise(() => {}))
      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [],
        Pending: [createJob('live-1', 'pending')]
      })
      vi.mocked(api.getHistory).mockResolvedValue([])

      await store.update()

      expect(store.pendingTasks.map((task) => task.jobId)).toEqual(['live-1'])
    })

    it('lists a job resumed between the two reads only in the live queue', async () => {
      vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled = true
      vi.mocked(api.getHistory).mockResolvedValue([])
      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [],
        Pending: [createJob('resumed', 'pending')]
      })
      vi.mocked(api.getHeldJobs).mockResolvedValue([
        createJob('resumed', 'held_budget'),
        createJob('still-held', 'held_budget')
      ])

      await store.update()
      await settle()

      expect(store.pendingTasks.map((task) => task.jobId)).toEqual(['resumed'])
      expect(store.heldTasks.map((task) => task.jobId)).toEqual(['still-held'])
    })

    it('keeps the previous held list, minus resumed jobs, when a held read fails', async () => {
      vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled = true
      vi.mocked(api.getHistory).mockResolvedValue([])
      vi.mocked(api.getQueue).mockResolvedValueOnce({
        Running: [],
        Pending: []
      })
      vi.mocked(api.getHeldJobs).mockResolvedValueOnce([
        createJob('resumed', 'held_budget'),
        createJob('still-held', 'held_budget')
      ])
      await store.update()
      await settle()
      vi.mocked(api.getQueue).mockResolvedValueOnce({
        Running: [],
        Pending: [createJob('resumed', 'pending')]
      })
      vi.mocked(api.getHeldJobs).mockRejectedValueOnce(new Error('held down'))

      await store.update()
      await settle()

      expect(store.pendingTasks.map((task) => task.jobId)).toEqual(['resumed'])
      expect(store.heldTasks.map((task) => task.jobId)).toEqual(['still-held'])
    })

    it('drops a held job once history lists it, even when the held read fails', async () => {
      vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled = true
      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValueOnce([])
      vi.mocked(api.getHeldJobs).mockResolvedValueOnce([
        createJob('cancelled', 'held_budget'),
        createJob('still-held', 'held_budget')
      ])
      await store.update()
      await settle()
      vi.mocked(api.getHistory).mockResolvedValueOnce([
        createJob('cancelled', 'cancelled')
      ])
      vi.mocked(api.getHeldJobs).mockRejectedValueOnce(new Error('held down'))

      await store.update()
      await settle()

      expect(store.heldTasks.map((task) => task.jobId)).toEqual(['still-held'])
    })

    it('reads held jobs again after an update that came in during a held read', async () => {
      vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled = true
      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([])
      let finishFirstRead: (jobs: JobListItem[]) => void = () => {}
      vi.mocked(api.getHeldJobs)
        .mockReturnValueOnce(
          new Promise((resolve) => {
            finishFirstRead = resolve
          })
        )
        .mockResolvedValueOnce([])
      await store.update()
      await store.update()

      finishFirstRead([createJob('cancelled', 'held_budget')])
      await settle()

      expect(api.getHeldJobs).toHaveBeenCalledTimes(2)
      expect(store.heldTasks).toEqual([])
    })

    it('shows a job that moved from pending to held when the held read lands first', async () => {
      vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled = true
      vi.mocked(api.getHistory).mockResolvedValue([])
      vi.mocked(api.getQueue).mockResolvedValueOnce({
        Running: [],
        Pending: [createJob('job-1', 'pending')]
      })
      vi.mocked(api.getHeldJobs).mockResolvedValueOnce([])
      await store.update()
      await settle()
      vi.mocked(api.getHeldJobs).mockResolvedValueOnce([
        createJob('job-1', 'held_budget')
      ])
      let finishQueue: (queue: {
        Running: JobListItem[]
        Pending: JobListItem[]
      }) => void = () => {}
      vi.mocked(api.getQueue).mockReturnValueOnce(
        new Promise((resolve) => {
          finishQueue = resolve
        })
      )

      const update = store.update()
      await settle()
      finishQueue({ Running: [], Pending: [] })
      await update

      expect(store.pendingTasks).toEqual([])
      expect(store.heldTasks.map((task) => task.jobId)).toEqual(['job-1'])
    })

    it('should clear loading state even if the queue fetch fails', async () => {
      vi.mocked(api.getQueue).mockRejectedValue(new Error('API error'))
      vi.mocked(api.getHistory).mockResolvedValue([])

      await store.update()
      expect(store.isLoading).toBe(false)
    })

    it.for([
      { reason: 'a failed read', error: new Error('API error'), logs: 3 },
      {
        reason: 'an auth-backoff suppression',
        error: new JobsAuthSuppressedError(),
        logs: 0
      }
    ])(
      'keeps every list and logs $logs times on $reason',
      async ({ error, logs }) => {
        vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled =
          true
        vi.mocked(api.getQueue).mockResolvedValueOnce({
          Running: [createRunningJob(1, 'run-1')],
          Pending: []
        })
        vi.mocked(api.getHistory).mockResolvedValueOnce([
          createHistoryJob(1, 'done-1')
        ])
        vi.mocked(api.getHeldJobs).mockResolvedValueOnce([
          createJob('held-1', 'held_budget')
        ])
        await store.update()
        await settle()
        vi.mocked(api.getQueue).mockRejectedValueOnce(error)
        vi.mocked(api.getHistory).mockRejectedValueOnce(error)
        vi.mocked(api.getHeldJobs).mockRejectedValueOnce(error)

        await store.update()
        await settle()

        expect(store.runningTasks.map((task) => task.jobId)).toEqual(['run-1'])
        expect(store.historyTasks.map((task) => task.jobId)).toEqual(['done-1'])
        expect(store.heldTasks.map((task) => task.jobId)).toEqual(['held-1'])
        expect(console.error).toHaveBeenCalledTimes(logs)
      }
    )
  })

  describe('update() - single-flight coalescing', () => {
    it('should coalesce concurrent calls into one re-fetch', async () => {
      let resolveQueue!: QueueResolver
      vi.mocked(api.getQueue).mockImplementation(
        () =>
          new Promise<QueueResponse>((resolve) => {
            resolveQueue = resolve
          })
      )
      vi.mocked(api.getHistory).mockResolvedValue([])

      // First call starts the in-flight request
      const first = store.update()
      expect(api.getQueue).toHaveBeenCalledTimes(1)

      // These calls arrive while the first is in flight — they should coalesce
      void store.update()
      void store.update()
      void store.update()

      // No additional HTTP requests fired
      expect(api.getQueue).toHaveBeenCalledTimes(1)

      // Resolve the in-flight request
      resolveQueue({ Running: [], Pending: [] })
      await first

      // A single re-fetch should fire because dirty was set
      expect(api.getQueue).toHaveBeenCalledTimes(2)
    })

    it('should apply every response (no starvation)', async () => {
      const firstRunning = createRunningJob(1, 'run-1')
      const secondRunning = createRunningJob(2, 'run-2')

      let resolveQueue!: QueueResolver
      vi.mocked(api.getQueue).mockImplementation(
        () =>
          new Promise<QueueResponse>((resolve) => {
            resolveQueue = resolve
          })
      )
      vi.mocked(api.getHistory).mockResolvedValue([])

      // First call
      const first = store.update()

      // Second call coalesces
      void store.update()

      // Resolve first — data should be applied (not discarded)
      resolveQueue({ Running: [firstRunning], Pending: [] })
      await first

      expect(store.runningTasks).toHaveLength(1)
      expect(store.runningTasks[0].jobId).toBe('run-1')

      // The coalesced re-fetch fires; resolve it with new data
      resolveQueue({ Running: [secondRunning], Pending: [] })
      // Wait for the re-fetch to complete
      await new Promise((r) => setTimeout(r, 0))

      expect(store.runningTasks).toHaveLength(1)
      expect(store.runningTasks[0].jobId).toBe('run-2')
    })

    it('should not fire duplicate requests when no calls arrive during flight', async () => {
      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([])

      await store.update()

      expect(api.getQueue).toHaveBeenCalledTimes(1)
      expect(api.getHistory).toHaveBeenCalledTimes(1)
    })

    it('should clear loading state after coalesced re-fetch completes', async () => {
      let resolveQueue!: QueueResolver
      vi.mocked(api.getQueue).mockImplementation(
        () =>
          new Promise<QueueResponse>((resolve) => {
            resolveQueue = resolve
          })
      )
      vi.mocked(api.getHistory).mockResolvedValue([])

      const first = store.update()
      void store.update() // coalesce

      resolveQueue({ Running: [], Pending: [] })
      await first

      // isLoading should be true again for the re-fetch
      expect(store.isLoading).toBe(true)

      resolveQueue({ Running: [], Pending: [] })
      await new Promise((r) => setTimeout(r, 0))

      expect(store.isLoading).toBe(false)
    })

    it('should allow new requests after coalesced re-fetch completes', async () => {
      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([])

      await store.update()
      expect(api.getQueue).toHaveBeenCalledTimes(1)

      await store.update()
      expect(api.getQueue).toHaveBeenCalledTimes(2)
    })
  })

  describe('updateFresh()', () => {
    it('waits for the trailing re-fetch when a fetch is already in flight', async () => {
      const resolvers: QueueResolver[] = []
      vi.mocked(api.getQueue).mockImplementation(
        () =>
          new Promise<QueueResponse>((resolve) => {
            resolvers.push(resolve)
          })
      )
      vi.mocked(api.getHistory).mockResolvedValue([])
      const stale = store.update()
      let fresh = false
      const freshUpdate = store.updateFresh().then(() => {
        fresh = true
      })

      resolvers[0]({ Running: [createRunningJob(1, 'stale')], Pending: [] })
      await stale
      await vi.advanceTimersByTimeAsync(0)
      expect(fresh).toBe(false)

      resolvers[1]({ Running: [], Pending: [] })
      await freshUpdate
      expect(store.runningTasks).toEqual([])
      expect(api.getQueue).toHaveBeenCalledTimes(2)
    })
  })

  describe('update() - sorting', () => {
    it('should sort tasks by job.priority descending', async () => {
      const job1 = createHistoryJob(1, 'hist-1')
      const job2 = createHistoryJob(5, 'hist-2')
      const job3 = createHistoryJob(3, 'hist-3')

      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([job1, job2, job3])

      await store.update()

      expect(store.historyTasks[0].job.priority).toBe(5)
      expect(store.historyTasks[1].job.priority).toBe(3)
      expect(store.historyTasks[2].job.priority).toBe(1)
    })

    it('should preserve API sort order for pending tasks', async () => {
      const pend1 = createPendingJob(10, 'pend-1')
      const pend2 = createPendingJob(15, 'pend-2')
      const pend3 = createPendingJob(12, 'pend-3')

      // API returns pre-sorted data (newest first)
      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [],
        Pending: [pend2, pend3, pend1] // Pre-sorted by create_time desc
      })
      vi.mocked(api.getHistory).mockResolvedValue([])

      await store.update()

      expect(store.pendingTasks[0].job.priority).toBe(15)
      expect(store.pendingTasks[1].job.priority).toBe(12)
      expect(store.pendingTasks[2].job.priority).toBe(10)
    })
  })

  it('preserves active task identity across equivalent queue snapshots', async () => {
    const pending = createPendingJob(1, 'pending')
    const running = createRunningJob(2, 'running')
    vi.mocked(api.getQueue)
      .mockResolvedValueOnce({ Running: [running], Pending: [pending] })
      .mockResolvedValueOnce({
        Running: [{ ...running }],
        Pending: [{ ...pending }]
      })
    vi.mocked(api.getHistory).mockResolvedValue([])
    await store.update()
    const initialRunning = store.runningTasks
    const initialPending = store.pendingTasks

    await store.update()

    expect(store.runningTasks).toBe(initialRunning)
    expect(store.pendingTasks).toBe(initialPending)
  })

  describe('update() - queue index collision (THE BUG FIX)', () => {
    it('should NOT confuse different prompts with same job.priority', async () => {
      const hist1 = createHistoryJob(50, 'prompt-uuid-aaa')

      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([hist1])

      await store.update()
      expect(store.historyTasks).toHaveLength(1)
      expect(store.historyTasks[0].jobId).toBe('prompt-uuid-aaa')

      const hist2 = createHistoryJob(51, 'prompt-uuid-bbb')
      vi.mocked(api.getHistory).mockResolvedValue([hist2])

      await store.update()

      expect(store.historyTasks).toHaveLength(1)
      expect(store.historyTasks[0].jobId).toBe('prompt-uuid-bbb')
      expect(store.historyTasks[0].job.priority).toBe(51)
    })

    it('should correctly reconcile when job.priority is reused', async () => {
      const hist1 = createHistoryJob(100, 'first-prompt-at-100')
      const hist2 = createHistoryJob(99, 'prompt-at-99')

      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([hist1, hist2])

      await store.update()
      expect(store.historyTasks).toHaveLength(2)

      const hist3 = createHistoryJob(101, 'second-prompt-at-101')
      vi.mocked(api.getHistory).mockResolvedValue([hist3, hist2])

      await store.update()

      expect(store.historyTasks).toHaveLength(2)
      const jobIds = store.historyTasks.map((t) => t.jobId)
      expect(jobIds).toContain('second-prompt-at-101')
      expect(jobIds).toContain('prompt-at-99')
      expect(jobIds).not.toContain('first-prompt-at-100')
    })

    it('should handle multiple job.priority collisions simultaneously', async () => {
      const hist1 = createHistoryJob(10, 'old-at-10')
      const hist2 = createHistoryJob(20, 'old-at-20')
      const hist3 = createHistoryJob(30, 'keep-at-30')

      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([hist3, hist2, hist1])

      await store.update()
      expect(store.historyTasks).toHaveLength(3)

      const newHist1 = createHistoryJob(31, 'new-at-31')
      const newHist2 = createHistoryJob(32, 'new-at-32')
      vi.mocked(api.getHistory).mockResolvedValue([newHist2, newHist1, hist3])

      await store.update()

      expect(store.historyTasks).toHaveLength(3)
      const jobIds = store.historyTasks.map((t) => t.jobId)
      expect(jobIds).toEqual(['new-at-32', 'new-at-31', 'keep-at-30'])
    })
  })

  describe('update() - history reconciliation', () => {
    it('should keep existing items still on server (by jobId)', async () => {
      const hist1 = createHistoryJob(10, 'existing-1')
      const hist2 = createHistoryJob(9, 'existing-2')

      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([hist1, hist2])

      await store.update()
      expect(store.historyTasks).toHaveLength(2)

      const hist3 = createHistoryJob(11, 'new-1')
      vi.mocked(api.getHistory).mockResolvedValue([hist3, hist1, hist2])

      await store.update()

      expect(store.historyTasks).toHaveLength(3)
      expect(store.historyTasks.map((t) => t.jobId)).toContain('existing-1')
      expect(store.historyTasks.map((t) => t.jobId)).toContain('existing-2')
      expect(store.historyTasks.map((t) => t.jobId)).toContain('new-1')
    })

    it('should remove items no longer on server', async () => {
      const hist1 = createHistoryJob(10, 'remove-me')
      const hist2 = createHistoryJob(9, 'keep-me')

      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([hist1, hist2])

      await store.update()
      expect(store.historyTasks).toHaveLength(2)

      vi.mocked(api.getHistory).mockResolvedValue([hist2])

      await store.update()

      expect(store.historyTasks).toHaveLength(1)
      expect(store.historyTasks[0].jobId).toBe('keep-me')
    })

    it('should add new items from server', async () => {
      const hist1 = createHistoryJob(5, 'old-1')

      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([hist1])

      await store.update()

      const hist2 = createHistoryJob(6, 'new-1')
      const hist3 = createHistoryJob(7, 'new-2')
      vi.mocked(api.getHistory).mockResolvedValue([hist3, hist2, hist1])

      await store.update()

      expect(store.historyTasks).toHaveLength(3)
      expect(store.historyTasks.map((t) => t.jobId)).toContain('new-1')
      expect(store.historyTasks.map((t) => t.jobId)).toContain('new-2')
    })

    it('should recreate TaskItemImpl when outputs_count changes', async () => {
      // Initial load without outputs_count
      const jobWithoutOutputsCount = createHistoryJob(10, 'job-1')
      delete jobWithoutOutputsCount.outputs_count

      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([jobWithoutOutputsCount])

      await store.update()
      expect(store.historyTasks).toHaveLength(1)
      const initialTask = store.historyTasks[0]
      expect(initialTask.outputsCount).toBeUndefined()

      // Second load with outputs_count now populated
      const jobWithOutputsCount = {
        ...createHistoryJob(10, 'job-1'),
        outputs_count: 2
      }
      vi.mocked(api.getHistory).mockResolvedValue([jobWithOutputsCount])

      await store.update()

      // Should have recreated the TaskItemImpl with new outputs_count
      expect(store.historyTasks).toHaveLength(1)
      const updatedTask = store.historyTasks[0]
      expect(updatedTask.outputsCount).toBe(2)
      // Should be a different instance
      expect(updatedTask).not.toBe(initialTask)
    })

    it('replaces a reused history task when its deployment is renamed', async () => {
      const deployment = {
        deployment_id: 'dep-flux',
        release_id: 'rel-flux-3',
        build_name: 'Flux Studio'
      }
      const job = { ...createHistoryJob(10, 'job-1'), deployment }

      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([job])
      await store.update()

      vi.mocked(api.getHistory).mockResolvedValue([
        { ...job, deployment: { ...deployment, build_name: 'Flux Pro' } }
      ])
      await store.update()

      expect(store.historyTasks[0].job.deployment).toEqual({
        ...deployment,
        build_name: 'Flux Pro'
      })
    })

    it.for([
      ['can_cancel', { can_cancel: true }, { can_cancel: false }],
      ['can_delete', { can_delete: true }, { can_delete: false }]
    ] as const)(
      'replaces a reused history task when %s changes',
      async ([field, initialFlags, updatedFlags]) => {
        const job = { ...createHistoryJob(10, 'job-perm'), ...initialFlags }

        vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
        vi.mocked(api.getHistory).mockResolvedValue([job])
        await store.update()
        const initialTask = store.historyTasks[0]

        vi.mocked(api.getHistory).mockResolvedValue([
          { ...job, ...updatedFlags }
        ])
        await store.update()

        expect(store.historyTasks[0]).not.toBe(initialTask)
        expect(store.historyTasks[0].job[field]).toBe(false)
      }
    )

    it('replaces a history task when the preview changes at the same output count', async () => {
      const preview = {
        filename: 'first.png',
        type: 'output' as const,
        nodeId: '1',
        mediaType: 'images'
      }
      const job = {
        ...createHistoryJob(10, 'job-1'),
        outputs_count: 1,
        preview_output: preview
      }
      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory)
        .mockResolvedValueOnce([job])
        .mockResolvedValueOnce([
          { ...job, preview_output: { ...preview, filename: 'updated.png' } }
        ])
      await store.update()

      await store.update()

      expect(store.historyTasks[0].previewOutput?.filename).toBe('updated.png')
    })

    it('should reuse TaskItemImpl when outputs_count unchanged', async () => {
      const job = {
        ...createHistoryJob(10, 'job-1'),
        outputs_count: 2
      }

      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([job])

      await store.update()
      const initialTask = store.historyTasks[0]
      const initialHistoryTasks = store.historyTasks

      // Same job with same outputs_count
      vi.mocked(api.getHistory).mockResolvedValue([{ ...job }])

      await store.update()

      // Should reuse the same instance
      expect(store.historyTasks[0]).toBe(initialTask)
      // Should preserve array identity when history is unchanged
      expect(store.historyTasks).toBe(initialHistoryTasks)
    })
  })

  describe('update() - maxHistoryItems limit', () => {
    it('should enforce maxHistoryItems limit', async () => {
      store.maxHistoryItems = 3

      const jobs = Array.from({ length: 5 }, (_, i) =>
        createHistoryJob(10 - i, `hist-${i}`)
      )

      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue(jobs)

      await store.update()

      expect(store.historyTasks).toHaveLength(3)
      expect(store.historyTasks[0].job.priority).toBe(10)
      expect(store.historyTasks[1].job.priority).toBe(9)
      expect(store.historyTasks[2].job.priority).toBe(8)
    })

    it('should respect maxHistoryItems when combining new and existing', async () => {
      store.maxHistoryItems = 5

      const initial = Array.from({ length: 3 }, (_, i) =>
        createHistoryJob(10 + i, `existing-${i}`)
      )

      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue(initial)

      await store.update()
      expect(store.historyTasks).toHaveLength(3)

      const newJobs = Array.from({ length: 4 }, (_, i) =>
        createHistoryJob(20 + i, `new-${i}`)
      )
      vi.mocked(api.getHistory).mockResolvedValue([...newJobs, ...initial])

      await store.update()

      expect(store.historyTasks).toHaveLength(5)
      expect(store.historyTasks[0].job.priority).toBe(23)
    })

    it('should handle maxHistoryItems = 0', async () => {
      store.maxHistoryItems = 0

      const jobs = [createHistoryJob(10, 'hist-1')]

      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue(jobs)

      await store.update()

      expect(store.historyTasks).toHaveLength(0)
    })

    it('should handle maxHistoryItems = 1', async () => {
      store.maxHistoryItems = 1

      const jobs = [
        createHistoryJob(10, 'hist-1'),
        createHistoryJob(9, 'hist-2')
      ]

      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue(jobs)

      await store.update()

      expect(store.historyTasks).toHaveLength(1)
      expect(store.historyTasks[0].job.priority).toBe(10)
    })

    it('should dynamically adjust when maxHistoryItems changes', async () => {
      store.maxHistoryItems = 10

      const jobs = Array.from({ length: 15 }, (_, i) =>
        createHistoryJob(20 - i, `hist-${i}`)
      )

      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue(jobs)

      await store.update()
      expect(store.historyTasks).toHaveLength(10)

      store.maxHistoryItems = 5
      vi.mocked(api.getHistory).mockResolvedValue(jobs)

      await store.update()
      expect(store.historyTasks).toHaveLength(5)
    })
  })

  describe('computed properties', () => {
    it('tasks should combine pending, running, and history in correct order', async () => {
      const running = createRunningJob(5, 'run-1')
      const pending1 = createPendingJob(6, 'pend-1')
      const pending2 = createPendingJob(7, 'pend-2')
      const hist1 = createHistoryJob(3, 'hist-1')
      const hist2 = createHistoryJob(4, 'hist-2')

      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [running],
        Pending: [pending1, pending2]
      })
      vi.mocked(api.getHistory).mockResolvedValue([hist2, hist1])

      await store.update()

      expect(store.tasks).toHaveLength(5)
      expect(store.tasks[0].taskType).toBe('Pending')
      expect(store.tasks[1].taskType).toBe('Pending')
      expect(store.tasks[2].taskType).toBe('Running')
      expect(store.tasks[3].taskType).toBe('History')
      expect(store.tasks[4].taskType).toBe('History')
    })

    it('hasPendingTasks should be true when pending tasks exist', async () => {
      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [],
        Pending: [createPendingJob(1, 'pend-1')]
      })
      vi.mocked(api.getHistory).mockResolvedValue([])

      await store.update()
      expect(store.hasPendingTasks).toBe(true)
    })

    it('hasPendingTasks should be false when no pending tasks', async () => {
      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([])

      await store.update()
      expect(store.hasPendingTasks).toBe(false)
    })

    it('lastJobHistoryPriority should return highest job priority', async () => {
      const hist1 = createHistoryJob(10, 'hist-1')
      const hist2 = createHistoryJob(25, 'hist-2')
      const hist3 = createHistoryJob(15, 'hist-3')

      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([hist1, hist2, hist3])

      await store.update()
      expect(store.lastJobHistoryPriority).toBe(25)
    })

    it('lastJobHistoryPriority should be -1 when no history', async () => {
      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([])

      await store.update()
      expect(store.lastJobHistoryPriority).toBe(-1)
    })
  })

  describe('clear()', () => {
    beforeEach(async () => {
      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [createRunningJob(1, 'run-1')],
        Pending: [createPendingJob(2, 'pend-1')]
      })
      vi.mocked(api.getHistory).mockResolvedValue([
        createHistoryJob(3, 'hist-1')
      ])
      await store.update()
    })

    it.for([
      {
        name: 'local 404',
        detail: () => new Response(null, { status: 404 }),
        elapsed: 120_000,
        resolved: [
          {
            phase: 'resolved',
            outcome: 'queue_status_unknown',
            duration_ms: 120_000
          }
        ]
      },
      {
        name: 'started during clear',
        detail: () => Response.json(createJob('pend-1', 'in_progress', 2)),
        resolved: []
      },
      {
        name: 'confirmed Cloud cancellation',
        detail: () => Response.json(createJob('pend-1', 'cancelled', 2)),
        isCloud: true,
        resolved: [{ phase: 'resolved', outcome: 'queue_status_unknown' }]
      },
      {
        name: 'Cloud 404',
        detail: () => new Response(null, { status: 404 }),
        isCloud: true,
        resolved: []
      },
      {
        name: 'failed lookup',
        detail: () => new Response(null, { status: 503 }),
        elapsed: 120_000,
        resolved: [
          {
            phase: 'resolved',
            outcome: 'queue_status_unknown',
            duration_ms: 120_000
          }
        ]
      }
    ])(
      'records the expected Run outcome after a queue clear for $name',
      async ({ detail, isCloud = false, elapsed = 0, resolved }) => {
        const cloud = vi
          .spyOn(distribution, 'isCloud', 'get')
          .mockReturnValue(isCloud)
        onTestFinished(() => cloud.mockRestore())
        const emit = vi.fn()
        const attempt = runImageOutput.start('local', emit)
        attempt.beginSubmission(['save-image'])
        attempt.accept('pend-1')
        onTestFinished(() =>
          runImageOutput.observeFailure('pend-1', 'cancelled')
        )

        const client = new ComfyApi({
          isCloud,
          featureFlagOverride: () => undefined,
          onFreeMemory: () => {}
        })
        const detailFetch = vi
          .spyOn(client, 'fetchApi')
          .mockResolvedValue(detail())
        vi.mocked(api.getJobStatus).mockImplementation(
          client.getJobStatus.bind(client)
        )
        vi.mocked(api.clearItems).mockResolvedValue(true)

        expect(await store.clear(['queue'])).toBe(true)
        expect(detailFetch).toHaveBeenCalledWith(
          '/jobs/pend-1',
          expect.objectContaining({ signal: expect.any(AbortSignal) })
        )
        await settle()
        await vi.advanceTimersByTimeAsync(elapsed)

        expect(emit.mock.calls.map(([event]) => event)).toEqual([
          expect.objectContaining({ phase: 'started' }),
          ...resolved.map((event) => expect.objectContaining(event))
        ])
      }
    )

    it('leaves Run timing active without looking up jobs when the clear fails', async () => {
      const emit = vi.fn()
      const attempt = runImageOutput.start('local', emit)
      attempt.beginSubmission(['save-image'])
      attempt.accept('pend-1')
      onTestFinished(() => runImageOutput.observeFailure('pend-1', 'cancelled'))
      const detail = vi.mocked(api.getJobStatus)
      vi.mocked(api.clearItems).mockResolvedValue(false)

      expect(await store.clear(['queue'])).toBe(false)
      expect(detail).not.toHaveBeenCalled()
      await settle()

      expect(emit.mock.calls.map(([event]) => event)).toEqual([
        expect.objectContaining({ phase: 'started' })
      ])
    })

    it('settles a cleared Run missing from the pending snapshot during refresh', async () => {
      const promptId = 'newly-accepted-run'
      const emit = vi.fn()
      const attempt = runImageOutput.start('local', emit)
      attempt.beginSubmission(['save-image'])
      attempt.accept(promptId)
      onTestFinished(() => runImageOutput.observeFailure(promptId, 'cancelled'))
      vi.mocked(api.clearItems).mockResolvedValue(true)
      vi.mocked(api.getJobStatus).mockResolvedValue('cancelled')

      let resolveQueue!: QueueResolver
      vi.mocked(api.getQueue).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveQueue = resolve
          })
      )
      const refresh = store.update()
      try {
        expect(store.pendingTasks.map((task) => task.jobId)).toEqual(['pend-1'])
        expect(await store.clear(['queue'])).toBe(true)
        expect(api.getJobStatus).toHaveBeenCalledWith(
          promptId,
          expect.any(AbortSignal)
        )
        expect(emit).toHaveBeenLastCalledWith(
          expect.objectContaining({
            phase: 'resolved',
            outcome: 'queue_status_unknown'
          })
        )
      } finally {
        resolveQueue({ Running: [], Pending: [] })
        await refresh
      }
    })

    it('checks a removed Run after its acknowledgement arrives', async () => {
      const promptId = 'late-acknowledgement'
      const emit = vi.fn()
      const attempt = runImageOutput.start('cloud', emit)
      attempt.beginSubmission(['save-image'])
      onTestFinished(() => runImageOutput.observeFailure(promptId, 'cancelled'))
      vi.mocked(api.clearItems).mockResolvedValue(true)
      vi.mocked(api.getJobStatus).mockResolvedValue('cancelled')

      expect(await store.clear(['queue'])).toBe(true)
      expect(api.getJobStatus).not.toHaveBeenCalled()
      const laterRun = runImageOutput.start('cloud', vi.fn())
      laterRun.beginSubmission(['save-image'])
      laterRun.accept('after-clear')
      onTestFinished(() =>
        runImageOutput.observeFailure('after-clear', 'cancelled')
      )
      attempt.accept(promptId)

      await vi.waitFor(() =>
        expect(emit).toHaveBeenLastCalledWith(
          expect.objectContaining({
            phase: 'resolved',
            outcome: 'queue_status_unknown'
          })
        )
      )
      expect(api.getJobStatus).toHaveBeenCalledOnce()
      expect(api.getJobStatus).toHaveBeenCalledWith(
        promptId,
        expect.any(AbortSignal)
      )
    })

    it('checks a late acknowledgement after a successful clear followed by a failed clear', async () => {
      const emit = vi.fn()
      const attempt = runImageOutput.start('local', emit)
      attempt.beginSubmission(['save-image'])
      onTestFinished(() => runImageOutput.observeFailure('pend-1', 'cancelled'))
      vi.mocked(api.clearItems)
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false)
      vi.mocked(api.getJobStatus).mockResolvedValue('cancelled')

      expect(await store.clear(['queue'])).toBe(true)
      expect(await store.clear(['queue'])).toBe(false)
      attempt.accept('pend-1')
      await settle()

      expect(emit).toHaveBeenLastCalledWith(
        expect.objectContaining({
          phase: 'resolved',
          outcome: 'queue_status_unknown'
        })
      )
      expect(api.getJobStatus).toHaveBeenCalledOnce()
    })

    it('checks a Run submitted while a clear response is pending', async () => {
      const emit = vi.fn()
      const attempt = runImageOutput.start('local', emit)
      onTestFinished(() => runImageOutput.observeFailure('pend-1', 'cancelled'))

      let finishClear!: (cleared: boolean) => void
      vi.mocked(api.clearItems).mockReturnValueOnce(
        new Promise<boolean>((resolve) => {
          finishClear = resolve
        })
      )
      vi.mocked(api.getJobStatus).mockResolvedValue('cancelled')

      const result = store.clear(['queue'])
      attempt.beginSubmission(['save-image'])
      attempt.accept('pend-1')
      expect(api.getJobStatus).not.toHaveBeenCalled()
      finishClear(true)

      expect(await result).toBe(true)
      expect(emit).toHaveBeenLastCalledWith(
        expect.objectContaining({
          phase: 'resolved',
          outcome: 'queue_status_unknown'
        })
      )
    })

    it('preserves cancellation-time uncertainty when a later queue clear returns first', async () => {
      const emit = vi.fn()
      const attempt = runImageOutput.start('local', emit)
      attempt.beginSubmission(['save-image'])
      attempt.accept('pend-1')
      onTestFinished(() => runImageOutput.observeFailure('pend-1', 'cancelled'))

      let finishFirstClear!: (cleared: boolean) => void
      const firstResponse = new Promise<boolean>((resolve) => {
        finishFirstClear = resolve
      })
      vi.mocked(api.clearItems)
        .mockReturnValueOnce(firstResponse)
        .mockResolvedValueOnce(true)
      vi.mocked(api.getJobStatus).mockResolvedValue('cancelled')

      vi.advanceTimersByTime(25)
      const firstClear = store.clear(['queue'])
      vi.advanceTimersByTime(50)
      const queueCleared = await store.clear(['queue'])
      const outcomeBeforeFirstResponse = emit.mock.lastCall?.[0]
      finishFirstClear(true)

      expect(await firstClear).toBe(true)
      expect(queueCleared).toBe(true)
      expect(outcomeBeforeFirstResponse).toEqual(
        expect.objectContaining({
          phase: 'resolved',
          outcome: 'queue_status_unknown',
          duration_ms: 120_000
        })
      )
      expect(emit).toHaveBeenCalledTimes(2)
    })

    it('preserves uncertainty when a new clear starts during a status lookup', async () => {
      const emit = vi.fn()
      const attempt = runImageOutput.start('local', emit)
      attempt.beginSubmission(['save-image'])
      attempt.accept('pend-1')
      onTestFinished(() => runImageOutput.observeFailure('pend-1', 'cancelled'))

      let finishStatus!: (status: 'cancelled') => void
      const statusResponse = new Promise<'cancelled'>((resolve) => {
        finishStatus = resolve
      })
      let finishSecondClear!: (cleared: boolean) => void
      const secondResponse = new Promise<boolean>((resolve) => {
        finishSecondClear = resolve
      })
      vi.mocked(api.clearItems)
        .mockResolvedValueOnce(true)
        .mockReturnValueOnce(secondResponse)
      vi.mocked(api.getJobStatus).mockReturnValueOnce(statusResponse)

      vi.advanceTimersByTime(25)
      expect(await store.clear(['queue'])).toBe(true)
      vi.advanceTimersByTime(50)
      const secondClear = store.clear(['queue'])
      finishStatus('cancelled')
      await vi.advanceTimersByTimeAsync(0)
      const outcomeBeforeSecondResponse = emit.mock.lastCall?.[0]
      finishSecondClear(true)

      expect(await secondClear).toBe(true)
      expect(outcomeBeforeSecondResponse).toEqual(
        expect.objectContaining({
          phase: 'resolved',
          outcome: 'queue_status_unknown',
          duration_ms: 120_000
        })
      )
      expect(emit).toHaveBeenCalledTimes(2)
    })

    it('keeps queue cancellation timing unresolved when the clear response crosses the deadline', async () => {
      const emit = vi.fn()
      const attempt = runImageOutput.start('local', emit)
      attempt.beginSubmission(['save-image'])
      attempt.accept('pend-1')
      onTestFinished(() => runImageOutput.observeFailure('pend-1', 'cancelled'))

      let finishClear!: (cleared: boolean) => void
      vi.mocked(api.clearItems).mockReturnValueOnce(
        new Promise<boolean>((resolve) => {
          finishClear = resolve
        })
      )
      vi.mocked(api.getJobStatus).mockResolvedValue('cancelled')

      vi.advanceTimersByTime(119_999)
      const result = store.clear(['queue'])
      await vi.advanceTimersByTimeAsync(2)
      const eventsBeforeClearResponse = emit.mock.calls.map(([event]) => event)
      finishClear(true)

      expect(await result).toBe(true)
      expect(eventsBeforeClearResponse).toEqual([
        expect.objectContaining({ phase: 'started' })
      ])
      expect(emit).toHaveBeenLastCalledWith(
        expect.objectContaining({
          phase: 'resolved',
          outcome: 'queue_status_unknown',
          duration_ms: 120_000
        })
      )
    })

    it('settles a confirmed queue clear before a slow history clear returns', async () => {
      const emit = vi.fn()
      const attempt = runImageOutput.start('local', emit)
      attempt.beginSubmission(['save-image'])
      attempt.accept('pend-1')
      onTestFinished(() => runImageOutput.observeFailure('pend-1', 'cancelled'))

      let finishHistory!: (cleared: boolean) => void
      const historyResponse = new Promise<boolean>((resolve) => {
        finishHistory = resolve
      })
      vi.mocked(api.clearItems)
        .mockResolvedValueOnce(true)
        .mockReturnValueOnce(historyResponse)
      vi.mocked(api.getJobStatus).mockResolvedValue('cancelled')

      vi.advanceTimersByTime(119_999)
      const result = store.clear()
      await vi.advanceTimersByTimeAsync(2)
      const outcomeBeforeHistory = emit.mock.lastCall?.[0]
      finishHistory(false)

      expect(await result).toBe(false)
      expect(api.clearItems).toHaveBeenNthCalledWith(1, 'queue')
      expect(api.clearItems).toHaveBeenNthCalledWith(2, 'history')
      expect(api.getJobStatus).toHaveBeenCalledWith(
        'pend-1',
        expect.any(AbortSignal)
      )
      expect(emit).toHaveBeenCalledTimes(2)
      expect(outcomeBeforeHistory).toEqual(
        expect.objectContaining({
          phase: 'resolved',
          outcome: 'queue_status_unknown',
          duration_ms: 120_000
        })
      )
    })

    it('keeps listening for completion when history is gone after queue clear', async () => {
      const promptId = 'completed-run'
      const emit = vi.fn()
      const attempt = runImageOutput.start('local', emit)
      attempt.beginSubmission(['save-image'])
      attempt.accept(promptId)
      onTestFinished(() => runImageOutput.observeFailure(promptId, 'cancelled'))
      vi.mocked(api.clearItems).mockResolvedValue(true)
      vi.mocked(api.getJobStatus).mockResolvedValue('not_found')

      expect(await store.clear(['queue'])).toBe(true)
      expect(api.getJobStatus).toHaveBeenCalledWith(
        promptId,
        expect.any(AbortSignal)
      )
      await settle()
      expect(emit).toHaveBeenCalledTimes(1)
      runImageOutput.observeExecutionCompleted(promptId)
      runImageOutput.recordCachedNodes(promptId, ['save-image'])

      expect(emit).toHaveBeenLastCalledWith(
        expect.objectContaining({ phase: 'resolved', outcome: 'cache_only' })
      )
    })

    it('preserves timing uncertainty when a clear succeeds after the confirmation wait', async () => {
      const emit = vi.fn()
      const attempt = runImageOutput.start('local', emit)
      attempt.beginSubmission(['save-image'])
      attempt.accept('pend-1')
      onTestFinished(() => runImageOutput.observeFailure('pend-1', 'cancelled'))
      const timeout = vi
        .spyOn(AbortSignal, 'timeout')
        .mockImplementation((ms) => {
          const controller = new AbortController()
          setTimeout(() => controller.abort(), ms)
          return controller.signal
        })
      onTestFinished(() => timeout.mockRestore())

      let finishClear!: (cleared: boolean) => void
      vi.mocked(api.clearItems).mockReturnValueOnce(
        new Promise<boolean>((resolve) => {
          finishClear = resolve
        })
      )
      vi.advanceTimersByTime(119_999)
      const result = store.clear(['queue'])
      await vi.advanceTimersByTimeAsync(5_001)
      const outcomeBeforeConfirmation = emit.mock.lastCall?.[0]
      finishClear(true)

      expect(await result).toBe(true)
      expect(outcomeBeforeConfirmation).toEqual(
        expect.objectContaining({
          outcome: 'queue_status_unknown',
          duration_ms: 120_000
        })
      )
      expect(api.getJobStatus).not.toHaveBeenCalled()
    })

    it('bounds the timing wait when a queue-clear lookup is stuck', async () => {
      const promptId = 'stuck-clear-lookup'
      const emit = vi.fn()
      const attempt = runImageOutput.start('cloud', emit)
      attempt.beginSubmission(['save-image'])
      attempt.accept(promptId)
      onTestFinished(() => runImageOutput.observeFailure(promptId, 'cancelled'))
      vi.mocked(api.clearItems).mockResolvedValue(true)
      vi.mocked(api.getJobStatus).mockReturnValue(new Promise(() => {}))
      const timeout = vi
        .spyOn(AbortSignal, 'timeout')
        .mockImplementation((ms) => {
          const controller = new AbortController()
          setTimeout(() => controller.abort(), ms)
          return controller.signal
        })

      vi.advanceTimersByTime(119_999)
      expect(await store.clear(['queue'])).toBe(true)
      expect(timeout).toHaveBeenCalledWith(5_000)
      await vi.advanceTimersByTimeAsync(2)
      expect(emit).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(4_998)

      expect(emit).toHaveBeenLastCalledWith(
        expect.objectContaining({
          outcome: 'queue_status_unknown',
          duration_ms: 120_000
        })
      )
    })

    it.for([
      {
        name: 'HTTP failure',
        fetch: async () => new Response(null, { status: 503 }),
        cleared: false,
        ids: ['pend-1', 'run-1', 'new-job']
      },
      {
        name: 'network failure',
        fetch: async () => Promise.reject(new TypeError('Failed to fetch')),
        cleared: false,
        ids: ['pend-1', 'run-1', 'new-job']
      },
      {
        name: 'success',
        fetch: async () => new Response(null, { status: 200 }),
        cleared: true,
        ids: ['run-1', 'new-job']
      }
    ])(
      'preserves unrelated initialization and cleans captured IDs only on $name',
      async ({ fetch, cleared, ids }) => {
        const client = new ComfyApi({
          isCloud: false,
          featureFlagOverride: () => undefined,
          onFreeMemory: () => {}
        })
        const executionStore = useExecutionStore()
        executionStore.initializingJobIds = new Set(['pend-1', 'run-1'])
        vi.spyOn(client, 'fetchApi').mockImplementation(async () => {
          store.pendingTasks = [
            new TaskItemImpl(createPendingJob(4, 'new-job'))
          ]
          executionStore.initializingJobIds.add('new-job')
          return fetch()
        })
        vi.mocked(api.clearItems).mockImplementation(
          client.clearItems.bind(client)
        )
        vi.mocked(api.getQueue).mockRejectedValue(
          new Error('refresh unavailable')
        )

        expect(await store.clear(['queue'])).toBe(cleared)
        expect(executionStore.initializingJobIds).toEqual(new Set(ids))
      }
    )

    it.for([
      { queueCleared: true, historyCleared: false, ids: [] },
      { queueCleared: false, historyCleared: true, ids: ['pend-1'] }
    ])(
      'cleans initialization only for the successful list: %j',
      async ({ queueCleared, historyCleared, ids }) => {
        const executionStore = useExecutionStore()
        executionStore.initializingJobIds = new Set(['pend-1'])
        vi.mocked(api.clearItems).mockImplementation(async (type) =>
          type === 'queue' ? queueCleared : historyCleared
        )

        expect(await store.clear()).toBe(false)
        expect(executionStore.initializingJobIds).toEqual(new Set(ids))
      }
    )

    it('should clear both queue and history by default', async () => {
      vi.mocked(api.clearItems).mockResolvedValue(true)
      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([])

      await store.clear()

      expect(api.clearItems).toHaveBeenCalledTimes(2)
      expect(api.clearItems).toHaveBeenCalledWith('queue')
      expect(api.clearItems).toHaveBeenCalledWith('history')
      expect(store.runningTasks).toHaveLength(0)
      expect(store.pendingTasks).toHaveLength(0)
      expect(store.historyTasks).toHaveLength(0)
    })

    it('should clear only queue when specified', async () => {
      vi.mocked(api.clearItems).mockResolvedValue(true)
      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([
        createHistoryJob(3, 'hist-1')
      ])

      await store.clear(['queue'])

      expect(api.clearItems).toHaveBeenCalledTimes(1)
      expect(api.clearItems).toHaveBeenCalledWith('queue')
      expect(store.historyTasks).toHaveLength(1)
    })

    it('should clear only history when specified', async () => {
      vi.mocked(api.clearItems).mockResolvedValue(true)
      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [createRunningJob(1, 'run-1')],
        Pending: [createPendingJob(2, 'pend-1')]
      })
      vi.mocked(api.getHistory).mockResolvedValue([])

      await store.clear(['history'])

      expect(api.clearItems).toHaveBeenCalledTimes(1)
      expect(api.clearItems).toHaveBeenCalledWith('history')
      expect(store.runningTasks).toHaveLength(1)
      expect(store.pendingTasks).toHaveLength(1)
    })

    it('should do nothing when empty array passed', async () => {
      await store.clear([])

      expect(api.clearItems).not.toHaveBeenCalled()
    })
  })

  describe('delete()', () => {
    it('should delete task from queue', async () => {
      const job = createPendingJob(1, 'pend-1')
      const task = new TaskItemImpl(job)

      vi.mocked(api.deleteItem).mockResolvedValue(true)
      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([])

      await store.delete(task)

      expect(api.deleteItem).toHaveBeenCalledWith('queue', 'pend-1')
    })

    it('should delete task from history', async () => {
      const job = createHistoryJob(1, 'hist-1')
      const task = new TaskItemImpl(job, createTaskOutput())

      vi.mocked(api.deleteItem).mockResolvedValue(true)
      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([])

      await store.delete(task)

      expect(api.deleteItem).toHaveBeenCalledWith('history', 'hist-1')
    })

    it('should refresh store after deletion', async () => {
      const job = createPendingJob(1, 'pend-1')
      const task = new TaskItemImpl(job)

      vi.mocked(api.deleteItem).mockResolvedValue(true)
      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([])

      await store.delete(task)

      expect(api.getQueue).toHaveBeenCalled()
      expect(api.getHistory).toHaveBeenCalled()
    })
  })

  describe('update deduplication (coalescing)', () => {
    it('should coalesce concurrent calls — second call does not fire its own request', async () => {
      let resolveQueue!: QueueResolver

      vi.mocked(api.getQueue).mockImplementation(
        () =>
          new Promise<QueueResponse>((resolve) => {
            resolveQueue = resolve
          })
      )
      vi.mocked(api.getHistory).mockResolvedValue([])

      const firstUpdate = store.update()
      const secondUpdate = store.update()

      // Only one HTTP request should have been made
      expect(api.getQueue).toHaveBeenCalledTimes(1)

      // Second call returns immediately (coalesced)
      await secondUpdate

      // Resolve the in-flight request
      resolveQueue({ Running: [], Pending: [createPendingJob(2, 'new-job')] })
      await firstUpdate

      expect(store.pendingTasks).toHaveLength(1)
      expect(store.pendingTasks[0].jobId).toBe('new-job')

      // A re-fetch fires because dirty was set
      expect(api.getQueue).toHaveBeenCalledTimes(2)
    })

    it('should clear isLoading after in-flight request completes', async () => {
      let resolveQueue!: QueueResolver

      vi.mocked(api.getQueue).mockImplementation(
        () =>
          new Promise<QueueResponse>((resolve) => {
            resolveQueue = resolve
          })
      )
      vi.mocked(api.getHistory).mockResolvedValue([])

      const firstUpdate = store.update()
      expect(store.isLoading).toBe(true)

      // Second call coalesces and returns immediately
      void store.update()

      resolveQueue({ Running: [], Pending: [] })
      await firstUpdate

      // isLoading is true again because re-fetch was triggered
      expect(store.isLoading).toBe(true)

      // Resolve the re-fetch
      resolveQueue({ Running: [], Pending: [] })
      await new Promise((r) => setTimeout(r, 0))

      expect(store.isLoading).toBe(false)
    })

    it('should handle in-flight failure and still trigger coalesced re-fetch', async () => {
      let callCount = 0
      let resolveSecond!: QueueResolver

      vi.mocked(api.getQueue).mockImplementation(() => {
        callCount++
        if (callCount === 1) {
          return Promise.reject(new Error('network error'))
        }
        return new Promise<QueueResponse>((resolve) => {
          resolveSecond = resolve
        })
      })
      vi.mocked(api.getHistory).mockResolvedValue([])

      const firstUpdate = store.update()
      void store.update() // coalesces, sets dirty

      // First call resolves (allSettled absorbs the failure) but the dirty
      // flag still triggers a re-fetch when the in-flight request finishes.
      await firstUpdate
      expect(api.getQueue).toHaveBeenCalledTimes(2)

      resolveSecond({ Running: [], Pending: [createPendingJob(2, 'new-job')] })
      await new Promise((r) => setTimeout(r, 0))

      expect(store.pendingTasks).toHaveLength(1)
      expect(store.pendingTasks[0].jobId).toBe('new-job')
      expect(store.isLoading).toBe(false)
    })
  })

  describe('update() partial failures', () => {
    it('reconciles when the queue fetch succeeds, even with an empty snapshot', async () => {
      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getHistory).mockResolvedValue([])
      const executionStore = useExecutionStore()
      const reconcileSpy = vi.spyOn(executionStore, 'reconcileInitializingJobs')

      await store.update()

      expect(reconcileSpy).toHaveBeenCalledWith(new Set())
    })

    it('preserves prior queue state and skips reconcile when the queue fetch fails', async () => {
      vi.mocked(api.getQueue)
        .mockResolvedValueOnce({
          Running: [createRunningJob(0, 'run-1')],
          Pending: []
        })
        .mockRejectedValueOnce(new Error('network down'))
      vi.mocked(api.getHistory).mockResolvedValue([])
      const executionStore = useExecutionStore()
      const reconcileSpy = vi.spyOn(executionStore, 'reconcileInitializingJobs')

      await store.update()
      await store.update()

      expect(reconcileSpy).toHaveBeenCalledTimes(1)
      expect(reconcileSpy).toHaveBeenLastCalledWith(new Set())
      expect(store.runningTasks).toHaveLength(1)
      expect(store.runningTasks[0].jobId).toBe('run-1')
    })

    it('still updates history when only the queue fetch fails', async () => {
      vi.mocked(api.getQueue).mockRejectedValue(new Error('queue down'))
      vi.mocked(api.getHistory).mockResolvedValue([
        createHistoryJob(0, 'hist-1')
      ])

      await store.update()

      expect(store.historyTasks).toHaveLength(1)
      expect(store.historyTasks[0].jobId).toBe('hist-1')
    })

    it('preserves history on HTTP failure and accepts a later empty snapshot', async () => {
      const client = new ComfyApi({
        isCloud: false,
        featureFlagOverride: () => undefined,
        onFreeMemory: () => {}
      })
      vi.spyOn(client, 'fetchApi')
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockResolvedValueOnce(
          Response.json({
            jobs: [],
            pagination: { total: 0, offset: 0, limit: 64, has_more: false }
          })
        )
      vi.mocked(api.getHistory).mockImplementation(
        client.getHistory.bind(client)
      )
      vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
      store.historyTasks = [new TaskItemImpl(createHistoryJob(3, 'saved-job'))]

      await store.update()

      expect(store.historyTasks.map((task) => task.jobId)).toEqual([
        'saved-job'
      ])
      expect(store.hasFetchedHistorySnapshot).toBe(false)

      await store.update()

      expect(store.historyTasks).toEqual([])
      expect(store.hasFetchedHistorySnapshot).toBe(true)
    })

    it('still updates queue when only the history fetch fails', async () => {
      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [createRunningJob(0, 'run-1')],
        Pending: []
      })
      vi.mocked(api.getHistory).mockRejectedValue(new Error('history down'))

      await store.update()

      expect(store.runningTasks).toHaveLength(1)
      expect(store.runningTasks[0].jobId).toBe('run-1')
    })

    it('preserves prior state and skips reconcile when both fetches fail', async () => {
      vi.mocked(api.getQueue)
        .mockResolvedValueOnce({
          Running: [createRunningJob(0, 'run-1')],
          Pending: []
        })
        .mockRejectedValueOnce(new Error('queue down'))
      vi.mocked(api.getHistory)
        .mockResolvedValueOnce([createHistoryJob(0, 'hist-1')])
        .mockRejectedValueOnce(new Error('history down'))
      const executionStore = useExecutionStore()
      const reconcileSpy = vi.spyOn(executionStore, 'reconcileInitializingJobs')

      await store.update()
      await store.update()

      expect(reconcileSpy).toHaveBeenCalledTimes(1)
      expect(store.runningTasks).toHaveLength(1)
      expect(store.runningTasks[0].jobId).toBe('run-1')
      expect(store.historyTasks).toHaveLength(1)
      expect(store.historyTasks[0].jobId).toBe('hist-1')
      expect(store.isLoading).toBe(false)
    })
  })
})
