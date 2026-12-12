import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { fromPartial } from '@total-typescript/shoehorn'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'

import { useReconnectQueueRefresh } from '@/platform/queue/runtime/useReconnectQueueRefresh'
import { JobNotFoundError } from '@comfyorg/api-client/jobs/fetchJobs'
import type { JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import { api } from '@/scripts/api'
import { useExecutionStore } from '@/stores/executionStore'
import { useJobPreviewStore } from '@/stores/jobPreviewStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import {
  createSharedObjectUrl,
  releaseSharedObjectUrl
} from '@/utils/objectUrlUtil'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'

function makeJob(id: string, status: JobListItem['status']): JobListItem {
  return {
    id,
    status,
    create_time: 0,
    update_time: 0,
    last_state_update: 0,
    priority: 0
  }
}

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolveFn, rejectFn) => {
    resolve = resolveFn
    reject = rejectFn
  })
  return { promise, resolve, reject }
}

vi.mock(import('@/scripts/api'))
vi.mock(import('@/composables/useFeatureFlags'))

describe('useReconnectQueueRefresh', () => {
  beforeEach(() => {
    vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
    vi.mocked(api.getHistory).mockResolvedValue([])
    vi.mocked(api.getJobDetail).mockResolvedValue(undefined)
    useExecutionStore().bindExecutionEvents()
  })

  afterEach(() => {
    useExecutionStore().unbindExecutionEvents()
  })

  it('does not replay a missing job result after the project changes', async () => {
    const execution = useExecutionStore()
    const queue = useQueueStore()
    const scope = effectScope()
    const result = createDeferred<undefined>()
    setSelectedProjectId('old-project')
    scope.run(() => useReconnectQueueRefresh({ observeQueue: true }))
    try {
      execution.registerJobWorkflowIdMapping('old-job', 'wf-1')
      execution.queuedJobs['old-job'] = { nodes: {} }
      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [],
        Pending: [],
        complete: true
      })
      vi.mocked(api.getJobDetail).mockReturnValueOnce(result.promise)
      await queue.update()
      await vi.waitFor(() => expect(api.getJobDetail).toHaveBeenCalledTimes(1))
      setSelectedProjectId('new-project')
      await queue.update()
      result.reject(new JobNotFoundError())
      await vi.waitFor(() => expect(execution.queuedJobs['old-job']).toBeDefined())
      expect(api.getJobDetail).toHaveBeenCalledTimes(1)
      expect(execution.jobIdToWorkflowId.has('old-job')).toBe(true)
    } finally {
      scope.stop()
      setSelectedProjectId(undefined)
    }
  })

  it.for(['cancel', 'clear', 'external'])(
    'releases repeated pending removals confirmed after %s',
    async (operation) => {
      const execution = useExecutionStore()
      const queue = useQueueStore()
      const scope = effectScope()
      scope.run(() => useReconnectQueueRefresh({ observeQueue: true }))
      try {
        vi.mocked(api.getJobDetail).mockRejectedValue(new JobNotFoundError())
        vi.mocked(api.cancelJob).mockResolvedValue(undefined)
        vi.mocked(api.clearItems).mockResolvedValue(true)
        for (let i = 0; i < 3; i++) {
          const id = `removed-${i}`
          execution.storeJob({
            id,
            nodes: ['1'],
            promptOutput: { '1': { inputs: {}, class_type: 'TestNode' } },
            workflow: fromPartial<ComfyWorkflow>({
              path: '/workflows/pending.json',
              activeState: { id: 'wf-1' }
            }),
            mode: 'graph'
          })
          vi.mocked(api.getQueue).mockResolvedValueOnce({
            Running: [],
            Pending: [makeJob(id, 'pending')],
            complete: true
          })
          await queue.update()

          vi.mocked(api.getQueue).mockResolvedValue({
            Running: [],
            Pending: [],
            complete: true
          })
          if (operation === 'cancel') await api.cancelJob(id)
          if (operation === 'clear') {
            expect(await queue.clear(['queue'])).toBe(true)
          } else await queue.update()

          await vi.waitFor(() =>
            expect(execution.queuedJobs[id]).toBeUndefined()
          )
          expect(execution.jobIdToWorkflowId.has(id)).toBe(false)
        }
      } finally {
        scope.stop()
      }
    }
  )

  it('serializes queue observation with reconnect recovery', async () => {
    const execution = useExecutionStore()
    const queue = useQueueStore()
    const scope = effectScope()
    const refresh = scope.run(() =>
      useReconnectQueueRefresh({ observeQueue: true })
    )!
    try {
      execution.queuedJobs['observed'] = { nodes: {} }
      const result = createDeferred<JobListItem>()
      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [],
        Pending: [],
        complete: true
      })
      vi.mocked(api.getJobDetail).mockReturnValueOnce(result.promise)
      await queue.update()
      await vi.waitFor(() => expect(api.getJobDetail).toHaveBeenCalledTimes(1))
      const recovery = refresh()
      expect(api.getJobDetail).toHaveBeenCalledTimes(1)
      result.resolve(makeJob('observed', 'completed'))
      await recovery
      expect(api.getJobDetail).toHaveBeenCalledTimes(1)
      expect(execution.queuedJobs['observed']).toBeUndefined()
    } finally {
      scope.stop()
    }
  })

  it('does not look up followed jobs the same queue update reads as held', async () => {
    const execution = useExecutionStore()
    const queue = useQueueStore()
    const scope = effectScope()
    scope.run(() => useReconnectQueueRefresh({ observeQueue: true }))
    try {
      vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled = true
      const heldIds = Array.from({ length: 5 }, (_, i) => `held-${i}`)
      for (const id of heldIds) execution.queuedJobs[id] = { nodes: {} }
      vi.mocked(api.getHeldJobs).mockResolvedValue(
        heldIds.map((id) => makeJob(id, 'held_budget'))
      )
      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [],
        Pending: [],
        complete: true
      })
      for (let i = 0; i < 10; i++) await queue.update()
      await vi.waitFor(() => expect(api.getHeldJobs).toHaveBeenCalledTimes(10))
      await new Promise((resolve) => setTimeout(resolve))
      expect(api.getJobDetail).not.toHaveBeenCalled()
      expect(Object.keys(execution.queuedJobs)).toEqual(heldIds)

      vi.mocked(api.getHeldJobs).mockResolvedValue(
        heldIds.slice(1).map((id) => makeJob(id, 'held_budget'))
      )
      vi.mocked(api.getJobDetail).mockResolvedValue({
        ...makeJob('held-0', 'cancelled'),
        execution_end_time: 1
      })
      await queue.update()
      await vi.waitFor(() =>
        expect(execution.queuedJobs['held-0']).toBeUndefined()
      )
      expect(api.getJobDetail).toHaveBeenCalledExactlyOnceWith(
        'held-0',
        expect.any(AbortSignal),
        { reportMissing: true }
      )
    } finally {
      vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled = false
      scope.stop()
    }
  })

  it('gives a snapshot whose held read was coalesced the follow-up read', async () => {
    const execution = useExecutionStore()
    const queue = useQueueStore()
    const scope = effectScope()
    scope.run(() => useReconnectQueueRefresh({ observeQueue: true }))
    try {
      vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled = true
      const heldIds = Array.from({ length: 25 }, (_, i) => `held-${i}`)
      for (const id of heldIds) execution.queuedJobs[id] = { nodes: {} }
      const held = heldIds.map((id) => makeJob(id, 'held_budget'))
      const firstRead = createDeferred<JobListItem[]>()
      const followUpRead = createDeferred<JobListItem[]>()
      vi.mocked(api.getHeldJobs)
        .mockReturnValueOnce(firstRead.promise)
        .mockReturnValueOnce(followUpRead.promise)
      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [],
        Pending: [],
        complete: true
      })

      await queue.update()
      await queue.update()
      expect(api.getHeldJobs).toHaveBeenCalledTimes(1)

      firstRead.resolve(held)
      await vi.waitFor(() => expect(api.getHeldJobs).toHaveBeenCalledTimes(2))
      followUpRead.resolve(held)
      await new Promise((resolve) => setTimeout(resolve))
      expect(api.getJobDetail).not.toHaveBeenCalled()
      expect(Object.keys(execution.queuedJobs)).toEqual(heldIds)
    } finally {
      vi.mocked(useFeatureFlags().flags).workspaceBudgetsHardCapsEnabled = false
      scope.stop()
    }
  })

  it('aborts an observed detail request on scope disposal', async () => {
    const execution = useExecutionStore()
    const queue = useQueueStore()
    const scope = effectScope()
    scope.run(() => useReconnectQueueRefresh({ observeQueue: true }))
    let signal: AbortSignal | undefined
    try {
      execution.queuedJobs['observed'] = { nodes: {} }
      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [],
        Pending: [],
        complete: true
      })
      vi.mocked(api.getJobDetail).mockImplementation((_id, requestSignal) => {
        signal = requestSignal
        return new Promise((resolve) =>
          requestSignal?.addEventListener('abort', () => resolve(undefined), {
            once: true
          })
        )
      })
      await queue.update()
      await vi.waitFor(() => expect(signal).toBeDefined())
      scope.stop()
      expect(signal?.aborted).toBe(true)
      expect(execution.queuedJobs['observed']).toBeDefined()
    } finally {
      scope.stop()
    }
  })

  it('keeps ownership when a pending cancellation check races execution start', async () => {
    vi.useFakeTimers()
    const execution = useExecutionStore()
    const queue = useQueueStore()
    const scope = effectScope()
    scope.run(() => useReconnectQueueRefresh({ observeQueue: true }))
    try {
      const lookup = createDeferred<never>()
      execution.queuedJobs['racing'] = { nodes: {} }
      execution.registerJobWorkflowIdMapping('racing', 'wf-1')
      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [],
        Pending: [],
        complete: true
      })
      vi.mocked(api.getJobDetail).mockReturnValue(lookup.promise)
      vi.mocked(api.fetchApi).mockResolvedValue(
        Response.json({ queue_running: [] })
      )
      await queue.update()
      await vi.waitFor(() => expect(api.getJobDetail).toHaveBeenCalled())

      api.dispatchCustomEvent('execution_start', {
        prompt_id: 'racing',
        timestamp: 0
      })
      lookup.reject(new JobNotFoundError())
      await lookup.promise.catch(() => undefined)
      await vi.advanceTimersByTimeAsync(0)

      expect(execution.activeJobId).toBe('racing')
      expect(execution.jobIdToWorkflowId.has('racing')).toBe(true)
    } finally {
      scope.stop()
      vi.useRealTimers()
    }
  })

  it.for(['missed completion', 'confirmed removal with only a preview'])(
    'releases its active Blob URL after %s',
    async (outcome) => {
      const execution = useExecutionStore()
      const previews = useJobPreviewStore()
      useSettingStore().settingValues['Comfy.Execution.PreviewMethod'] =
        'latent2rgb'
      const create = vi.fn(() => 'blob:missed-terminal')
      const revoke = vi.fn()
      vi.stubGlobal(
        'URL',
        Object.assign(class extends URL {}, {
          createObjectURL: create,
          revokeObjectURL: revoke
        })
      )
      try {
        const url = createSharedObjectUrl(new Blob(['preview']))
        if (outcome === 'missed completion') {
          execution.queuedJobs['finished'] = { nodes: {} }
          api.dispatchCustomEvent('execution_start', {
            prompt_id: 'finished',
            timestamp: 0
          })
          vi.mocked(api.getJobDetail).mockResolvedValue(
            makeJob('finished', 'completed')
          )
        } else {
          vi.mocked(api.getJobDetail).mockRejectedValue(new JobNotFoundError())
        }
        previews.setPreviewUrl('finished', url)
        releaseSharedObjectUrl(url)

        expect(revoke).not.toHaveBeenCalled()
        await useReconnectQueueRefresh()()

        expect(execution.activeJobId).toBeNull()
        expect(previews.nodePreviewsByPromptId['finished']).toBeUndefined()
        expect(revoke).toHaveBeenCalledExactlyOnceWith(url)
      } finally {
        vi.unstubAllGlobals()
      }
    }
  )

  it('forwards running+pending job ids to clearActiveJobIfStale', async () => {
    vi.mocked(api.getQueue).mockResolvedValue({
      Running: [makeJob('run-1', 'in_progress')],
      Pending: [makeJob('pend-1', 'pending'), makeJob('pend-2', 'pending')]
    })
    const executionStore = useExecutionStore()
    const clearSpy = vi
      .spyOn(executionStore, 'clearActiveJobIfStale')
      .mockImplementation(() => {})

    const refresh = useReconnectQueueRefresh()
    await refresh()

    expect(clearSpy).toHaveBeenCalledTimes(1)
    expect(clearSpy).toHaveBeenCalledWith(
      new Set(['run-1', 'pend-1', 'pend-2'])
    )
  })

  it('passes an empty set when the queue is genuinely empty', async () => {
    const executionStore = useExecutionStore()
    const clearSpy = vi
      .spyOn(executionStore, 'clearActiveJobIfStale')
      .mockImplementation(() => {})

    const refresh = useReconnectQueueRefresh()
    await refresh()

    expect(clearSpy).toHaveBeenCalledWith(new Set())
  })

  it('reuses the prior queue snapshot when the fetch fails, so a still-running job is not falsely cleared', async () => {
    vi.mocked(api.getQueue)
      .mockResolvedValueOnce({
        Running: [makeJob('run-1', 'in_progress')],
        Pending: []
      })
      .mockRejectedValueOnce(new Error('network down'))
    const executionStore = useExecutionStore()
    const clearSpy = vi
      .spyOn(executionStore, 'clearActiveJobIfStale')
      .mockImplementation(() => {})

    const refresh = useReconnectQueueRefresh()
    await refresh() // primes the store with run-1
    await refresh() // network failure here — store must not go empty

    expect(clearSpy).toHaveBeenLastCalledWith(new Set(['run-1']))
  })

  describe('outputs of a run that finished while the socket was down', () => {
    const image = {
      filename: 'out.png',
      subfolder: '',
      type: 'output' as const
    }
    const finishedJob = {
      ...makeJob('job-1', 'completed'),
      outputs: { '9': { images: [image] } }
    }

    function followRun(jobId: string) {
      const executionStore = useExecutionStore()
      executionStore.activeJobId = jobId
      executionStore.queuedJobs[jobId] = { nodes: {} }
    }

    function replayedExecutedFrames() {
      return vi
        .mocked(api.dispatchCustomEvent)
        .mock.calls.filter(([type]) => type === 'executed')
    }

    function replayedExecutionFrames() {
      return vi
        .mocked(api.dispatchCustomEvent)
        .mock.calls.filter(([type]) =>
          [
            'executed',
            'execution_success',
            'execution_error',
            'execution_interrupted'
          ].includes(type)
        )
    }

    it('replays the finished run outputs as executed frames', async () => {
      followRun('job-1')
      vi.mocked(api.getJobDetail).mockResolvedValue(finishedJob)

      await useReconnectQueueRefresh()()

      expect(api.getJobDetail).toHaveBeenCalledWith(
        'job-1',
        expect.any(AbortSignal),
        { reportMissing: true }
      )
      expect(replayedExecutionFrames()).toEqual([
        [
          'executed',
          {
            node: '9',
            display_node: '9',
            output: { images: [image] },
            prompt_id: 'job-1'
          }
        ],
        [
          'execution_success',
          { prompt_id: 'job-1', timestamp: expect.any(Number) }
        ]
      ])
    })

    it('sends an expanded node output to the node it is displayed on', async () => {
      followRun('job-1')
      vi.mocked(api.getJobDetail).mockResolvedValue({
        ...makeJob('job-1', 'completed'),
        outputs: {
          '15.0.0.3': { images: [image] },
          '9': { images: [image] }
        },
        execution_meta: {
          '15.0.0.3': {
            node_id: '15.0.0.3',
            display_node: '15',
            parent_node: '15',
            real_node_id: '5'
          },
          '9': { node_id: '9', display_node: '9' },
          '4': null
        }
      })

      await useReconnectQueueRefresh()()

      expect(replayedExecutedFrames()).toEqual([
        ['executed', expect.objectContaining({ node: '9', display_node: '9' })],
        [
          'executed',
          expect.objectContaining({ node: '15.0.0.3', display_node: '15' })
        ]
      ])
    })

    it.for([
      ['no metadata', undefined],
      ['malformed metadata', 'not-an-object'],
      [
        'metadata without a display node',
        { '15.0.0.3': { node_id: '15.0.0.3' } }
      ]
    ] as const)(
      'falls back to the output key when the job detail has %s',
      async ([, executionMeta]) => {
        followRun('job-1')
        vi.mocked(api.getJobDetail).mockResolvedValue({
          ...makeJob('job-1', 'completed'),
          outputs: { '15.0.0.3': { images: [image] } },
          execution_meta: executionMeta
        })

        await useReconnectQueueRefresh()()

        expect(replayedExecutedFrames()).toEqual([
          [
            'executed',
            expect.objectContaining({
              node: '15.0.0.3',
              display_node: '15.0.0.3'
            })
          ]
        ])
      }
    )

    it('replays a display node output before the expanded output, as live', async () => {
      const own = { images: [{ ...image, filename: 'own.png' }] }
      const child = { images: [{ ...image, filename: 'child.png' }] }
      followRun('job-1')
      vi.mocked(api.getJobDetail).mockResolvedValue({
        ...makeJob('job-1', 'completed'),
        outputs: { '17:15.0.0.3': child, '17:15': own },
        execution_meta: {
          '17:15': { node_id: '17:15', display_node: '17:15' },
          '17:15.0.0.3': {
            node_id: '17:15.0.0.3',
            display_node: '17:15',
            parent_node: '17:15'
          }
        }
      })

      await useReconnectQueueRefresh()()

      expect(replayedExecutedFrames()).toEqual([
        [
          'executed',
          expect.objectContaining({
            node: '17:15',
            display_node: '17:15',
            output: own
          })
        ],
        [
          'executed',
          expect.objectContaining({
            node: '17:15.0.0.3',
            display_node: '17:15',
            output: child
          })
        ]
      ])
    })

    it('keeps a cached output on its own node when its metadata names the node that first ran it', async () => {
      followRun('job-1')
      vi.mocked(api.getJobDetail).mockResolvedValue({
        ...makeJob('job-1', 'completed'),
        outputs: { '7': { images: [image] } },
        execution_meta: { '7': { node_id: '4', display_node: '4' } }
      })

      await useReconnectQueueRefresh()()

      expect(replayedExecutedFrames()).toEqual([
        ['executed', expect.objectContaining({ node: '7', display_node: '7' })]
      ])
    })

    it('falls back to the output key when the display node is not a node id', async () => {
      followRun('job-1')
      vi.mocked(api.getJobDetail).mockResolvedValue({
        ...makeJob('job-1', 'completed'),
        outputs: { '7': { images: [image] } },
        execution_meta: { '7': { node_id: '7', display_node: ':' } }
      })

      await useReconnectQueueRefresh()()

      expect(replayedExecutedFrames()).toEqual([
        ['executed', expect.objectContaining({ node: '7', display_node: '7' })]
      ])
    })

    it('ignores execution_meta that comes back as a list', async () => {
      followRun('job-1')
      vi.mocked(api.getJobDetail).mockResolvedValue({
        ...makeJob('job-1', 'completed'),
        outputs: { '0': { images: [image] } },
        execution_meta: [{ display_node: '9' }]
      })

      await useReconnectQueueRefresh()()

      expect(replayedExecutedFrames()).toEqual([
        ['executed', expect.objectContaining({ node: '0', display_node: '0' })]
      ])
    })

    it('lets the terminal event clear the run after its output event', async () => {
      followRun('job-1')
      vi.mocked(api.getJobDetail).mockResolvedValue(finishedJob)
      const executionStore = useExecutionStore()

      await useReconnectQueueRefresh()()

      expect(replayedExecutionFrames().map(([type]) => type)).toEqual([
        'executed',
        'execution_success'
      ])
      expect(executionStore.activeJobId).toBeNull()
      expect(executionStore.queuedJobs).toEqual({})
    })

    it('falls back to the history preview when the job detail is unavailable', async () => {
      followRun('job-1')
      vi.mocked(api.getHistory).mockResolvedValue([
        {
          ...makeJob('job-1', 'completed'),
          outputs_count: 1,
          preview_output: { ...image, nodeId: '9', mediaType: 'images' }
        }
      ])

      await useReconnectQueueRefresh()()

      expect(replayedExecutedFrames()).toEqual([
        [
          'executed',
          expect.objectContaining({
            node: '9',
            output: { images: [expect.objectContaining(image)] }
          })
        ]
      ])
    })

    it('keeps following a queued run whose only history preview is text', async () => {
      useExecutionStore().queuedJobs['job-1'] = { nodes: {} }
      vi.mocked(api.getHistory).mockResolvedValue([
        {
          ...makeJob('job-1', 'completed'),
          outputs_count: 1,
          preview_output: {
            filename: '',
            subfolder: '',
            type: 'output',
            nodeId: '9',
            mediaType: 'text',
            content: 'hello'
          }
        }
      ])

      await useReconnectQueueRefresh()()

      expect(replayedExecutedFrames()).toEqual([])
      expect(Object.keys(useExecutionStore().queuedJobs)).toEqual(['job-1'])
    })

    it.for([3, null])(
      'does not replay a lone preview when the output count is %s',
      async (outputsCount) => {
        followRun('job-1')
        vi.mocked(api.getHistory).mockResolvedValue([
          {
            ...makeJob('job-1', 'completed'),
            outputs_count: outputsCount,
            preview_output: { ...image, nodeId: '9', mediaType: 'images' }
          }
        ])

        await useReconnectQueueRefresh()()

        expect(replayedExecutedFrames()).toEqual([])
      }
    )

    it('leaves a run that is still going to the live socket', async () => {
      followRun('job-1')
      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [makeJob('job-1', 'in_progress')],
        Pending: []
      })

      await useReconnectQueueRefresh()()

      expect(api.getJobDetail).not.toHaveBeenCalled()
      expect(replayedExecutedFrames()).toEqual([])
      expect(useExecutionStore().activeJobId).toBe('job-1')
    })

    it('dispatches a stored failure through the normal error handler', async () => {
      const executionStore = useExecutionStore()
      executionStore.queuedJobs['job-1'] = { nodes: {} }
      vi.mocked(api.getJobDetail).mockResolvedValue({
        ...finishedJob,
        status: 'failed',
        execution_error: {
          node_id: '9',
          node_type: 'SaveImage',
          exception_message: 'disk full',
          exception_type: 'OSError',
          traceback: ['trace']
        }
      })

      await useReconnectQueueRefresh()()

      expect(replayedExecutedFrames()).toEqual([])
      expect(replayedExecutionFrames()).toEqual([
        [
          'execution_error',
          expect.objectContaining({
            prompt_id: 'job-1',
            node_id: '9',
            node_type: 'SaveImage',
            executed: [],
            exception_message: 'disk full',
            exception_type: 'OSError',
            traceback: ['trace'],
            timestamp: expect.any(Number)
          })
        ]
      ])
      expect(executionStore.queuedJobs).toEqual({})
    })

    it('replays a stored validation failure with its node errors', async () => {
      const executionStore = useExecutionStore()
      executionStore.queuedJobs['job-1'] = { nodes: {} }
      const nodeErrors = {
        '72': {
          class_type: 'CheckpointLoaderSimple',
          dependent_outputs: ['75'],
          errors: [{ type: 'value_not_in_list', message: 'Value not in list' }]
        }
      }
      vi.mocked(api.getJobDetail).mockResolvedValue({
        ...finishedJob,
        status: 'failed',
        execution_error: {
          node_id: '72',
          node_type: 'CheckpointLoaderSimple',
          exception_message: 'Prompt outputs failed validation.',
          exception_type: 'ValidationError',
          traceback: [],
          node_errors: nodeErrors
        }
      })

      await useReconnectQueueRefresh()()

      expect(replayedExecutionFrames()).toEqual([
        [
          'execution_error',
          expect.objectContaining({ node_errors: nodeErrors })
        ]
      ])
    })

    it('dispatches a fallback error when a failed run has no stored error', async () => {
      const executionStore = useExecutionStore()
      executionStore.queuedJobs['job-1'] = { nodes: {} }
      vi.mocked(api.getJobDetail).mockResolvedValue({
        ...finishedJob,
        status: 'failed'
      })

      await useReconnectQueueRefresh()()

      expect(replayedExecutionFrames()).toEqual([
        [
          'execution_error',
          expect.objectContaining({
            prompt_id: 'job-1',
            exception_message:
              'The job failed while the live connection was unavailable.',
            exception_type: ''
          })
        ]
      ])
    })

    it('dispatches a cancelled run through the normal interruption handler', async () => {
      const executionStore = useExecutionStore()
      executionStore.queuedJobs['job-1'] = { nodes: {} }
      vi.mocked(api.getJobDetail).mockResolvedValue({
        ...finishedJob,
        status: 'cancelled'
      })

      await useReconnectQueueRefresh()()

      expect(replayedExecutionFrames()).toEqual([
        [
          'execution_interrupted',
          {
            prompt_id: 'job-1',
            timestamp: expect.any(Number),
            node_id: '',
            node_type: '',
            executed: []
          }
        ]
      ])
      expect(executionStore.queuedJobs).toEqual({})
    })

    it('keeps following a submitted job the queue snapshot does not list yet', async () => {
      const executionStore = useExecutionStore()
      executionStore.queuedJobs['job-2'] = { nodes: {} }
      vi.mocked(api.getJobDetail).mockResolvedValue(makeJob('job-2', 'pending'))

      await useReconnectQueueRefresh()()

      expect(replayedExecutedFrames()).toEqual([])
      expect(Object.keys(executionStore.queuedJobs)).toEqual(['job-2'])
    })

    it('restores a queued run that finished alongside the active one, once', async () => {
      const executionStore = useExecutionStore()
      executionStore.queuedJobs['job-0'] = { nodes: {} }
      followRun('job-1')
      vi.mocked(api.getJobDetail).mockImplementation(async (jobId) => ({
        ...finishedJob,
        id: jobId
      }))
      const refresh = useReconnectQueueRefresh()

      await refresh()
      await refresh()

      expect(replayedExecutedFrames()).toEqual([
        ['executed', expect.objectContaining({ prompt_id: 'job-0' })],
        ['executed', expect.objectContaining({ prompt_id: 'job-1' })]
      ])
      expect(executionStore.queuedJobs).toEqual({})
    })

    it('routes recovered output by job when another run starts during the fetch', async () => {
      followRun('job-1')
      const executionStore = useExecutionStore()
      vi.mocked(api.getJobDetail).mockImplementation(async () => {
        executionStore.activeJobId = 'job-new'
        executionStore.queuedJobs['job-new'] = { nodes: {} }
        return finishedJob
      })

      await useReconnectQueueRefresh()()

      expect(replayedExecutedFrames()).toEqual([
        ['executed', expect.objectContaining({ prompt_id: 'job-1' })]
      ])
      expect(executionStore.activeJobId).toBe('job-new')
      expect(Object.keys(executionStore.queuedJobs)).toContain('job-new')
    })

    it.for([
      { name: 'the recovered run is adopted', activeJobId: 'job-1' },
      { name: 'the active run ends', activeJobId: null }
    ])('still restores output when $name during refresh', async (scenario) => {
      followRun('job-1')
      const executionStore = useExecutionStore()
      vi.mocked(api.getJobDetail).mockImplementation(async () => {
        executionStore.activeJobId = scenario.activeJobId
        return finishedJob
      })

      await useReconnectQueueRefresh()()

      expect(replayedExecutedFrames()).toEqual([
        ['executed', expect.objectContaining({ prompt_id: 'job-1' })]
      ])
    })

    it('ignores runs this tab was not following', async () => {
      vi.mocked(api.getHistory).mockResolvedValue([
        {
          ...makeJob('someone-else', 'completed'),
          outputs_count: 1,
          preview_output: { ...image, nodeId: '9', mediaType: 'images' }
        }
      ])

      await useReconnectQueueRefresh()()

      expect(api.getJobDetail).not.toHaveBeenCalled()
      expect(replayedExecutedFrames()).toEqual([])
    })

    it('keeps a submitted job that becomes active during the refresh', async () => {
      const executionStore = useExecutionStore()
      executionStore.queuedJobs['job-2'] = { nodes: {} }
      vi.mocked(api.getJobDetail).mockImplementation(async () => {
        executionStore.activeJobId = 'job-2'
        return makeJob('job-2', 'in_progress')
      })

      await useReconnectQueueRefresh()()

      expect(executionStore.activeJobId).toBe('job-2')
      expect(Object.keys(executionStore.queuedJobs)).toEqual(['job-2'])
    })

    it('falls back to the history preview when the detail carries no outputs', async () => {
      followRun('job-1')
      vi.mocked(api.getJobDetail).mockResolvedValue(
        makeJob('job-1', 'completed')
      )
      vi.mocked(api.getHistory).mockResolvedValue([
        {
          ...makeJob('job-1', 'completed'),
          outputs_count: 1,
          preview_output: { ...image, nodeId: '9', mediaType: 'images' }
        }
      ])

      await useReconnectQueueRefresh()()

      expect(replayedExecutedFrames()).toEqual([
        ['executed', expect.objectContaining({ node: '9' })]
      ])
    })

    it('keeps following a queued run whose outputs could not be fetched', async () => {
      const executionStore = useExecutionStore()
      executionStore.queuedJobs['job-0'] = { nodes: {} }
      vi.mocked(api.getHistory).mockResolvedValue([
        { ...makeJob('job-0', 'completed'), outputs_count: 3 }
      ])

      await useReconnectQueueRefresh()()

      expect(replayedExecutedFrames()).toEqual([])
      expect(Object.keys(executionStore.queuedJobs)).toEqual(['job-0'])
    })

    it('restores a run that finished during an interrupted refresh on the rerun, once', async () => {
      followRun('job-1')
      vi.mocked(api.getQueue)
        .mockResolvedValueOnce({
          Running: [makeJob('job-1', 'in_progress')],
          Pending: []
        })
        .mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getJobDetail).mockResolvedValue(finishedJob)
      const refresh = useReconnectQueueRefresh()

      await Promise.all([refresh(), refresh()])

      expect(replayedExecutedFrames()).toEqual([
        ['executed', expect.objectContaining({ prompt_id: 'job-1' })]
      ])
      expect(useExecutionStore().activeJobId).toBeNull()
      expect(api.getQueue).toHaveBeenCalledTimes(2)
    })

    it('does not clear a queued run that started during the refresh', async () => {
      const executionStore = useExecutionStore()
      executionStore.queuedJobs['job-2'] = { nodes: {} }
      followRun('job-1')
      vi.mocked(api.getJobDetail).mockImplementation(async (jobId) => {
        if (jobId === 'job-2') return makeJob('job-2', 'in_progress')
        executionStore.activeJobId = 'job-2'
        return finishedJob
      })

      await useReconnectQueueRefresh()()

      expect(replayedExecutedFrames()).toEqual([
        ['executed', expect.objectContaining({ prompt_id: 'job-1' })]
      ])
      expect(executionStore.activeJobId).toBe('job-2')
    })

    it('does not clear another followed run that is still live', async () => {
      const executionStore = useExecutionStore()
      executionStore.queuedJobs['job-0'] = { nodes: {} }
      followRun('job-1')
      vi.mocked(api.getQueue).mockResolvedValue({
        Running: [makeJob('job-1', 'in_progress')],
        Pending: []
      })
      vi.mocked(api.getJobDetail).mockResolvedValue({
        ...finishedJob,
        id: 'job-0'
      })

      await useReconnectQueueRefresh()()

      expect(replayedExecutedFrames()).toEqual([
        ['executed', expect.objectContaining({ prompt_id: 'job-0' })]
      ])
      expect(executionStore.activeJobId).toBe('job-1')
      expect(Object.keys(executionStore.queuedJobs)).toEqual(['job-1'])
    })

    it('does not replay a run the restored socket already finished during the refresh', async () => {
      const executionStore = useExecutionStore()
      executionStore.queuedJobs['job-0'] = { nodes: {} }
      vi.mocked(api.getJobDetail).mockImplementation(async () => {
        delete executionStore.queuedJobs['job-0']
        return { ...finishedJob, id: 'job-0' }
      })

      await useReconnectQueueRefresh()()

      expect(replayedExecutedFrames()).toEqual([])
    })

    it('reads a fresh queue when a queue fetch was already in flight at reconnect', async () => {
      const queueStore = useQueueStore()
      vi.mocked(api.getQueue).mockResolvedValueOnce({
        Running: [makeJob('job-1', 'in_progress')],
        Pending: []
      })
      await queueStore.update()
      followRun('job-1')
      let answerStaleFetch!: () => void
      vi.mocked(api.getQueue)
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              answerStaleFetch = () =>
                resolve({
                  Running: [makeJob('job-1', 'in_progress')],
                  Pending: []
                })
            })
        )
        .mockResolvedValue({ Running: [], Pending: [] })
      vi.mocked(api.getJobDetail).mockResolvedValue(finishedJob)
      const staleFetch = queueStore.update()

      const refreshed = useReconnectQueueRefresh()()
      answerStaleFetch()
      await Promise.all([staleFetch, refreshed])

      expect(replayedExecutedFrames()).toEqual([
        ['executed', expect.objectContaining({ prompt_id: 'job-1' })]
      ])
      expect(useExecutionStore().activeJobId).toBeNull()
    })

    describe('when the server cannot say what became of a run', () => {
      it('gives up on a job detail request that never answers', async () => {
        const executionStore = useExecutionStore()
        executionStore.queuedJobs['job-0'] = { nodes: {} }
        vi.mocked(api.getJobDetail).mockReturnValue(new Promise(() => {}))

        const refreshed = useReconnectQueueRefresh()()
        await vi.runAllTimersAsync()
        await refreshed

        expect(Object.keys(executionStore.queuedJobs)).toEqual(['job-0'])
      })

      it('aborts a job detail request it stopped waiting for', async () => {
        const executionStore = useExecutionStore()
        executionStore.queuedJobs['job-0'] = { nodes: {} }
        const signals: (AbortSignal | undefined)[] = []
        vi.mocked(api.getJobDetail).mockImplementation((_jobId, signal) => {
          signals.push(signal)
          return new Promise(() => {})
        })

        const refreshed = useReconnectQueueRefresh()()
        await vi.runAllTimersAsync()
        await refreshed

        expect(signals).toHaveLength(2)
        expect(signals.every((signal) => signal?.aborted)).toBe(true)
      })

      it('retries once, so a transient failure does not lose the active run outputs', async () => {
        followRun('job-1')
        vi.mocked(api.getJobDetail)
          .mockResolvedValueOnce(undefined)
          .mockResolvedValue(finishedJob)

        const refreshed = useReconnectQueueRefresh()()
        await vi.runAllTimersAsync()
        await refreshed

        expect(replayedExecutedFrames()).toEqual([
          ['executed', expect.objectContaining({ prompt_id: 'job-1' })]
        ])
      })

      it('keeps a run across repeated inconclusive reconnects', async () => {
        followRun('job-0')
        const refresh = useReconnectQueueRefresh()

        for (let attempt = 0; attempt < 3; attempt++) {
          const refreshed = refresh()
          await vi.runAllTimersAsync()
          await refreshed
        }

        const execution = useExecutionStore()
        expect(Object.keys(execution.queuedJobs)).toEqual(['job-0'])
        expect(execution.activeJobId).toBe('job-0')
      })

      it('releases a completed run when history confirms completion and details are unavailable', async () => {
        followRun('job-0')
        vi.mocked(api.getHistory).mockResolvedValue([
          { ...makeJob('job-0', 'completed'), outputs_count: 3 }
        ])
        const refresh = useReconnectQueueRefresh()
        for (let attempt = 0; attempt < 3; attempt++) {
          const refreshed = refresh()
          await vi.runAllTimersAsync()
          await refreshed
        }

        const execution = useExecutionStore()
        expect(execution.queuedJobs).toEqual({})
        expect(execution.activeJobId).toBeNull()
      })
    })
  })
})
