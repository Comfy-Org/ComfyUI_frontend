import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  extractApiPrompt,
  extractWorkflow,
  fetchHistory,
  fetchHeldJobs,
  fetchHistoryPage,
  fetchJobAssets,
  fetchJobDetail,
  fetchQueue,
  JobNotFoundError
} from './fetchJobs'
import {
  clearJobsAuthBackoff,
  JobsAuthSuppressedError
} from './jobsAuthBackoff'
import type { RawJobListItem, JobsListResponse } from './jobTypes'

type JobsFetchApi = Parameters<typeof fetchHistory>[0]

function loggedText(spy: { mock: { calls: unknown[][] } }): string {
  return spy.mock.calls.flat().map(String).join('\n')
}

function createMockJob(
  id: string,
  status: RawJobListItem['status'] = 'completed',
  overrides: Partial<RawJobListItem> = {}
): RawJobListItem {
  return {
    id,
    status,
    create_time: Date.now(),
    ...overrides
  }
}

function createMockResponse(
  jobs: RawJobListItem[],
  total: number = jobs.length,
  pagination: Partial<JobsListResponse['pagination']> = {}
): JobsListResponse {
  return {
    jobs,
    pagination: {
      offset: pagination.offset ?? 0,
      limit: pagination.limit ?? 200,
      total,
      has_more: pagination.has_more ?? false
    }
  }
}

describe('fetchJobs', () => {
  beforeEach(() => {
    clearJobsAuthBackoff()
  })

  describe('auth failure backoff', () => {
    it.for([401, 403] as const)(
      'logs an auth %i once with detail and backs off further polls',
      async (status) => {
        const errorSpy = vi.mocked(console.error)
        const mockFetch = vi.fn().mockResolvedValue({
          ok: false,
          status,
          text: () =>
            Promise.resolve(
              JSON.stringify({ message: 'workspace membership not found' })
            )
        })

        for (let i = 0; i < 4; i++) await fetchHistory(mockFetch)

        expect(mockFetch).toHaveBeenCalledTimes(2)
        expect(errorSpy).toHaveBeenCalledTimes(1)
        expect(loggedText(errorSpy)).toContain(String(status))
        expect(loggedText(errorSpy)).toContain('workspace membership not found')
      }
    )

    it('logs the raw text (truncated at 200 chars) when the body is not JSON', async () => {
      const errorSpy = vi.mocked(console.error)
      const head = 'email not verified — '.padEnd(200, '.')
      const sentinel = 'TRUNCATED_TAIL'
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        statusText: 'Forbidden',
        text: () => Promise.resolve(head + sentinel)
      })

      await fetchHistory(mockFetch)

      const logged = loggedText(errorSpy)
      expect(logged).toContain(head)
      expect(logged).not.toContain(sentinel)
    })

    it('falls back to statusText when an auth-failure body is empty', async () => {
      const errorSpy = vi.mocked(console.error)
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        text: () => Promise.resolve('')
      })

      await fetchHistory(mockFetch)

      expect(loggedText(errorSpy)).toContain('Unauthorized')
    })

    it('recovers and polls normally once auth succeeds', async () => {
      const failing = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        text: () => Promise.resolve('')
      })
      await fetchHistory(failing)
      clearJobsAuthBackoff()

      const ok = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(createMockResponse([createMockJob('job1')]))
      })
      const result = await fetchHistory(ok)

      expect(ok).toHaveBeenCalledTimes(1)
      expect(result).toHaveLength(1)
    })

    const serverError = {
      ok: false,
      status: 500,
      text: () => Promise.resolve('boom')
    }
    const networkError = new TypeError('Failed to fetch')

    it.for([
      { status: 401, failure: '5xx' },
      { status: 401, failure: 'network error' },
      { status: 403, failure: '5xx' },
      { status: 403, failure: 'network error' }
    ] as const)(
      'ends an auth $status episode when a probe hits a $failure, logging every later failure',
      async ({ status, failure }) => {
        const errorSpy = vi.mocked(console.error)
        const authFailure = {
          ok: false,
          status,
          text: () => Promise.resolve('')
        }
        const mockFetch = vi.fn().mockResolvedValueOnce(authFailure)
        if (failure === '5xx') mockFetch.mockResolvedValue(serverError)
        else mockFetch.mockRejectedValue(networkError)

        for (let i = 0; i < 4; i++) await fetchHistory(mockFetch)
        expect(mockFetch).toHaveBeenCalledTimes(2)
        expect(errorSpy).toHaveBeenCalledTimes(2)

        for (let i = 0; i < 3; i++) await fetchHistory(mockFetch)
        expect(mockFetch).toHaveBeenCalledTimes(5)
        expect(errorSpy).toHaveBeenCalledTimes(5)
      }
    )
  })

  describe('throwOnError while backing off', () => {
    const unauthorized = () =>
      vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        text: () => Promise.resolve('')
      })

    it('rejects the opening auth failure with its status', async () => {
      await expect(
        fetchQueue(unauthorized(), { throwOnError: true })
      ).rejects.toThrow('401')
    })

    it('rejects suppressed polls with JobsAuthSuppressedError and no log', async () => {
      const errorSpy = vi.mocked(console.error)
      const mockFetch = unauthorized()
      await fetchQueue(mockFetch, { throwOnError: true }).catch(() => {})

      await expect(
        fetchHistory(mockFetch, 64, 0, { throwOnError: true })
      ).rejects.toBeInstanceOf(JobsAuthSuppressedError)
      await expect(fetchHeldJobs(mockFetch)).rejects.toBeInstanceOf(
        JobsAuthSuppressedError
      )
      expect(mockFetch).toHaveBeenCalledOnce()
      expect(errorSpy).not.toHaveBeenCalled()
    })

    it('opens one episode when concurrent fetches all fail auth', async () => {
      const mockFetch = unauthorized()

      const results = await Promise.allSettled([
        fetchQueue(mockFetch, { throwOnError: true }),
        fetchHistory(mockFetch, 64, 0, { throwOnError: true })
      ])

      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(
        results.map(
          (r) =>
            r.status === 'rejected' &&
            r.reason instanceof JobsAuthSuppressedError
        )
      ).toEqual([false, true])
    })
  })

  describe('non-auth failures', () => {
    it('logs a server error with its status, without backing off', async () => {
      const errorSpy = vi.mocked(console.error)
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        text: () => Promise.resolve('internal error')
      })

      const first = await fetchHistory(mockFetch)
      const second = await fetchHistory(mockFetch)

      expect(first).toEqual([])
      expect(second).toEqual([])
      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(loggedText(errorSpy)).toContain('Failed to fetch jobs: 500')
    })

    it('logs a network error and returns empty', async () => {
      const errorSpy = vi.mocked(console.error)
      const mockFetch = vi
        .fn()
        .mockRejectedValue(new TypeError('Failed to fetch'))

      const result = await fetchHistory(mockFetch)

      expect(result).toEqual([])
      expect(errorSpy).toHaveBeenCalled()
    })
  })

  describe('fetchHistory', () => {
    it('fetches completed jobs', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve(
            createMockResponse([
              createMockJob('job1', 'completed'),
              createMockJob('job2', 'completed')
            ])
          )
      })

      const result = await fetchHistory(mockFetch)

      expect(mockFetch).toHaveBeenCalledWith(
        '/jobs?status=completed,failed,cancelled&limit=200&offset=0'
      )
      expect(result).toHaveLength(2)
      expect(result[0].id).toBe('job1')
      expect(result[1].id).toBe('job2')
    })

    it('assigns synthetic priorities', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve(
            createMockResponse(
              [
                createMockJob('job1', 'completed'),
                createMockJob('job2', 'completed'),
                createMockJob('job3', 'completed')
              ],
              3
            )
          )
      })

      const result = await fetchHistory(mockFetch)

      // Priority should be assigned from total down
      expect(result[0].priority).toBe(3) // total - 0 - 0
      expect(result[1].priority).toBe(2) // total - 0 - 1
      expect(result[2].priority).toBe(1) // total - 0 - 2
    })

    it('calculates priority correctly with non-zero offset', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve(
            createMockResponse(
              [
                createMockJob('job4', 'completed'),
                createMockJob('job5', 'completed')
              ],
              10, // total of 10 jobs
              { offset: 5 }
            )
          )
      })

      // Fetch page 2 (offset=5)
      const result = await fetchHistory(mockFetch, 200, 5)

      expect(mockFetch).toHaveBeenCalledWith(
        '/jobs?status=completed,failed,cancelled&limit=200&offset=5'
      )
      // Priority base is total - offset = 10 - 5 = 5
      expect(result[0].priority).toBe(5) // (total - offset) - 0
      expect(result[1].priority).toBe(4) // (total - offset) - 1
    })

    it('preserves server-provided priority', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve(
            createMockResponse([
              createMockJob('job1', 'completed', { priority: 999 })
            ])
          )
      })

      const result = await fetchHistory(mockFetch)

      expect(result[0].priority).toBe(999)
    })

    it('returns empty array on error', async () => {
      const mockFetch = vi.fn().mockRejectedValue(new Error('Network error'))

      const result = await fetchHistory(mockFetch)

      expect(result).toEqual([])
    })

    it('returns empty array on non-ok response', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500
      })

      const result = await fetchHistory(mockFetch)

      expect(result).toEqual([])
    })

    it('parses batch containing text-only preview outputs', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve(
            createMockResponse([
              createMockJob('image-job', 'completed', {
                preview_output: {
                  filename: 'output.png',
                  subfolder: '',
                  type: 'output',
                  nodeId: '1',
                  mediaType: 'images'
                }
              }),
              createMockJob('text-job', 'completed', {
                preview_output: {
                  content: 'some generated text',
                  nodeId: '5',
                  mediaType: 'text'
                }
              }),
              createMockJob('no-preview-job', 'completed')
            ])
          )
      })

      const result = await fetchHistory(mockFetch)

      expect(result).toHaveLength(3)
      expect(result[0].id).toBe('image-job')
      expect(result[1].id).toBe('text-job')
      expect(result[2].id).toBe('no-preview-job')
    })

    const contractNodeErrors = {
      '4': {
        class_type: 'CheckpointLoaderSimple',
        dependent_outputs: ['9'],
        errors: [
          {
            type: 'value_not_in_list',
            message: 'Value not in list',
            details: 'ckpt_name: missing.safetensors',
            extra_info: {
              input_name: 'ckpt_name',
              received_value: 'missing.safetensors'
            }
          }
        ]
      }
    }
    const rawComfyNodeErrors = {
      '4': {
        class_type: 'LoadImage',
        dependent_outputs: ['9'],
        errors: [
          {
            type: 'value_not_in_list',
            message: 'Value not in list',
            details: 'image',
            extra_info: { input_name: 'image', received_value: ['a.png'] }
          }
        ]
      }
    }

    it.for([
      {
        name: 'keeps node errors in the contract shape',
        nodeErrors: contractNodeErrors,
        expected: contractNodeErrors
      },
      {
        name: 'keeps a node whose errors are outside the contract shape, without those errors',
        nodeErrors: rawComfyNodeErrors,
        expected: { '4': { ...rawComfyNodeErrors['4'], errors: [] } }
      },
      {
        name: 'keeps a malformed node with its parts outside the contract emptied',
        nodeErrors: {
          ...contractNodeErrors,
          '7': {
            class_type: 'LoadImage',
            errors: contractNodeErrors['4'].errors
          },
          '8': null
        },
        expected: {
          ...contractNodeErrors,
          '7': {
            class_type: 'LoadImage',
            dependent_outputs: [],
            errors: contractNodeErrors['4'].errors
          },
          '8': { class_type: '', dependent_outputs: [], errors: [] }
        }
      },
      {
        name: 'drops node errors that are not a node map and keeps the job',
        nodeErrors: ['not', 'a', 'map'],
        expected: undefined
      }
    ])('$name', async ({ nodeErrors, expected }) => {
      const failedJob = {
        ...createMockJob('job1', 'failed'),
        execution_error: {
          node_id: '4',
          node_type: 'CheckpointLoaderSimple',
          exception_message: 'Prompt outputs failed validation',
          exception_type: 'ValidationError',
          traceback: [],
          node_errors: nodeErrors
        }
      }
      const mockFetch = vi.fn<JobsFetchApi>().mockResolvedValue(
        Response.json({
          ...createMockResponse([createMockJob('job2', 'completed')]),
          jobs: [failedJob, createMockJob('job2', 'completed')]
        })
      )

      const result = await fetchHistory(mockFetch)

      expect(result.map((job) => job.id)).toEqual(['job1', 'job2'])
      expect(result[0].execution_error).toMatchObject({
        exception_type: 'ValidationError',
        exception_message: 'Prompt outputs failed validation'
      })
      expect(result[0].execution_error?.node_errors).toEqual(expected)
    })

    it('returns server pagination metadata for history pages', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve(
            createMockResponse(
              [
                createMockJob('job4', 'completed'),
                createMockJob('job5', 'completed')
              ],
              10,
              { offset: 5, limit: 2, has_more: true }
            )
          )
      })

      const result = await fetchHistoryPage(mockFetch, 2, 5)

      expect(mockFetch).toHaveBeenCalledWith(
        '/jobs?status=completed,failed,cancelled&limit=2&offset=5'
      )
      expect(result.jobs).toHaveLength(2)
      expect(result.offset).toBe(5)
      expect(result.limit).toBe(2)
      expect(result.total).toBe(10)
      expect(result.hasMore).toBe(true)
      expect(result.jobs[0].priority).toBe(5)
      expect(result.jobs[1].priority).toBe(4)
    })
  })

  describe('capped totals', () => {
    it.for([
      {
        list: 'history',
        fetchList: (fetchApi: JobsFetchApi) =>
          fetchHistory(fetchApi, 200, 0, { cappedTotal: true }),
        url: '/jobs?status=completed,failed,cancelled&limit=200&offset=0&capped_total=true'
      },
      {
        list: 'queue',
        fetchList: (fetchApi: JobsFetchApi) =>
          fetchQueue(fetchApi, { cappedTotal: true }),
        url: '/jobs?status=in_progress,pending&limit=200&offset=0&capped_total=true'
      }
    ])(
      'asks for a capped total on the $list list',
      async ({ fetchList, url }) => {
        const mockFetch = vi.fn().mockResolvedValue({
          ok: true,
          json: () => Promise.resolve(createMockResponse([]))
        })

        await fetchList(mockFetch)

        expect(mockFetch).toHaveBeenCalledWith(url)
      }
    )

    it('keeps history pages in order when the total is capped', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve(
              createMockResponse(
                [createMockJob('newest'), createMockJob('second')],
                10_000,
                { offset: 0, limit: 2, has_more: true }
              )
            )
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve(
              createMockResponse(
                [createMockJob('third'), createMockJob('fourth')],
                10_000,
                { offset: 2, limit: 2, has_more: true }
              )
            )
        })

      const firstPage = await fetchHistoryPage(mockFetch, 2, 0, {
        cappedTotal: true
      })
      const secondPage = await fetchHistoryPage(mockFetch, 2, 2, {
        cappedTotal: true
      })

      expect(
        [...firstPage.jobs, ...secondPage.jobs].map((job) => job.priority)
      ).toEqual([10_000, 9_999, 9_998, 9_997])
      expect(secondPage.hasMore).toBe(true)
    })
  })

  describe('fetchHeldJobs', () => {
    it('reads budget-held jobs in their own request, with their hold', async () => {
      const budgetHold = {
        reason: 'workspace_cap_exceeded',
        budget: {
          scope_kind: 'workspace',
          resets_at: '2026-12-31T00:00:00Z',
          set_by: 'owner'
        },
        can_resume: true
      }
      const heldJobs = Array.from({ length: 150 }, (_, index) =>
        createMockJob(`held${index}`, 'held_budget', {
          budget_hold: budgetHold
        })
      )
      const mockFetch = vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify(createMockResponse(heldJobs)))
        )
      )

      const result = await fetchHeldJobs(mockFetch)

      expect(mockFetch.mock.calls).toEqual([
        ['/jobs?status=held_budget&limit=200&offset=0']
      ])
      expect(result).toHaveLength(150)
      expect(result[0]).toEqual(
        expect.objectContaining({ id: 'held0', budget_hold: budgetHold })
      )
    })

    it('rejects when the held read fails', async () => {
      const mockFetch = vi.fn().mockRejectedValue(new Error('held down'))

      await expect(fetchHeldJobs(mockFetch)).rejects.toThrow('held down')
    })
  })

  describe('fetchQueue', () => {
    it('fetches running and pending jobs', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve(
            createMockResponse([
              createMockJob('running1', 'in_progress'),
              createMockJob('pending1', 'pending'),
              createMockJob('pending2', 'pending')
            ])
          )
      })

      const result = await fetchQueue(mockFetch)

      expect(mockFetch).toHaveBeenCalledWith(
        '/jobs?status=in_progress,pending&limit=200&offset=0'
      )
      expect(result.Running).toHaveLength(1)
      expect(result.Pending).toHaveLength(2)
      expect(result.Running[0].id).toBe('running1')
      expect(result.Pending[0].id).toBe('pending1')
    })

    it('reports whether the returned page contains every active job', async () => {
      const job = createMockJob('pending', 'pending')
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce(
          Response.json(createMockResponse([job], 201, { has_more: true }))
        )
        .mockResolvedValueOnce(Response.json(createMockResponse([job])))

      expect((await fetchQueue(mockFetch)).complete).toBe(false)
      expect((await fetchQueue(mockFetch)).complete).toBe(true)
    })

    it('assigns queue priorities above history', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve(
            createMockResponse([
              createMockJob('running1', 'in_progress'),
              createMockJob('pending1', 'pending')
            ])
          )
      })

      const result = await fetchQueue(mockFetch)

      // Queue priorities should be above 1_000_000 (QUEUE_PRIORITY_BASE)
      expect(result.Running[0].priority).toBeGreaterThan(1_000_000)
      expect(result.Pending[0].priority).toBeGreaterThan(1_000_000)
      // Pending should have higher priority than running
      expect(result.Pending[0].priority).toBeGreaterThan(
        result.Running[0].priority
      )
    })

    it('sends only the live queue request', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve(
            createMockResponse([createMockJob('pending1', 'pending')])
          )
      })

      await fetchQueue(mockFetch)

      expect(mockFetch.mock.calls).toEqual([
        ['/jobs?status=in_progress,pending&limit=200&offset=0']
      ])
    })

    it('returns empty arrays on error', async () => {
      const mockFetch = vi.fn().mockRejectedValue(new Error('Network error'))

      const result = await fetchQueue(mockFetch)

      expect(result).toEqual({ Running: [], Pending: [], complete: false })
    })

    it('propagates errors when requested', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 500 })

      await expect(
        fetchQueue(mockFetch, { throwOnError: true })
      ).rejects.toThrow('Failed to fetch jobs: 500')
    })

    it('does not describe suppressed queue reads as complete', async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        new Response('Unauthorized', { status: 401 })
      )
      await fetchQueue(mockFetch, { throwOnError: true }).catch(() => {})
      expect(await fetchQueue(mockFetch)).toEqual({
        Running: [],
        Pending: [],
        complete: false
      })
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it('rejects the first auth failure with detail, then suppresses quietly', async () => {
      const errorSpy = vi.mocked(console.error)
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        text: () => Promise.resolve('workspace membership not found')
      })

      const first = fetchQueue(mockFetch, { throwOnError: true })
      await expect(first).rejects.toThrow('workspace membership not found')
      await expect(first).rejects.not.toBeInstanceOf(JobsAuthSuppressedError)
      await expect(
        fetchQueue(mockFetch, { throwOnError: true })
      ).rejects.toBeInstanceOf(JobsAuthSuppressedError)

      expect(mockFetch).toHaveBeenCalledTimes(1)
      expect(errorSpy).not.toHaveBeenCalled()
    })
  })

  describe('fetchJobDetail', () => {
    it('reports a local job-route 404 separately from proxy and transport failures', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({ error: 'Job not found' }, { status: 404 })
        )
        .mockResolvedValueOnce(new Response('Not found', { status: 404 }))
        .mockRejectedValueOnce(new Error('Offline'))

      const read = () =>
        fetchJobDetail(mockFetch, 'job-1', undefined, { reportMissing: true })
      await expect(read()).rejects.toBeInstanceOf(JobNotFoundError)
      await expect(read()).resolves.toBeUndefined()
      await expect(read()).resolves.toBeUndefined()
    })

    it.for([
      { code: 'not_found', message: 'Not found' },
      { code: 'not_found', message: 'Job not found' },
      { error: 'Route not found' }
    ])(
      'does not infer job removal from an unverified 404 body: %j',
      async (body) => {
        const mockFetch = vi
          .fn()
          .mockResolvedValue(Response.json(body, { status: 404 }))
        await expect(
          fetchJobDetail(mockFetch, 'job-1', undefined, { reportMissing: true })
        ).resolves.toBeUndefined()
      }
    )

    it('only reports confirmed local removal when explicitly enabled', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValue(
          Response.json({ error: 'Job not found' }, { status: 404 })
        )
      await expect(
        fetchJobDetail(mockFetch, 'job-1', undefined, { reportMissing: false })
      ).resolves.toBeUndefined()
    })

    it('fetches job detail by id', async () => {
      const jobDetail = {
        ...createMockJob('job1', 'completed'),
        workflow: { extra_data: { extra_pnginfo: { workflow: {} } } },
        outputs: {
          '1': {
            images: [{ filename: 'test.png', subfolder: '', type: 'output' }]
          }
        }
      }
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(jobDetail)
      })

      const result = await fetchJobDetail(mockFetch, 'job1')

      expect(mockFetch).toHaveBeenCalledWith('/jobs/job1', {
        signal: undefined
      })
      expect(result?.id).toBe('job1')
      expect(result?.outputs).toBeDefined()
    })

    it('passes the abort signal to the request', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(createMockJob('job1', 'completed'))
      })
      const controller = new AbortController()

      await fetchJobDetail(mockFetch, 'job1', controller.signal)

      expect(mockFetch).toHaveBeenCalledWith('/jobs/job1', {
        signal: controller.signal
      })
    })

    it('reads a failed job whose execution error has a null traceback', async () => {
      const jobDetail = {
        ...createMockJob('job1', 'failed'),
        execution_error: {
          node_id: '5',
          node_type: 'KSampler',
          exception_message: 'boom',
          exception_type: 'RuntimeError',
          traceback: null
        }
      }
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(jobDetail)
      })

      const result = await fetchJobDetail(mockFetch, 'job1')

      expect(result?.execution_error).toMatchObject({
        exception_message: 'boom',
        traceback: null
      })
    })

    it('returns undefined for non-ok response', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404
      })

      const result = await fetchJobDetail(mockFetch, 'nonexistent')

      expect(result).toBeUndefined()
    })

    it('returns undefined on error', async () => {
      const mockFetch = vi.fn().mockRejectedValue(new Error('Network error'))

      const result = await fetchJobDetail(mockFetch, 'job1')

      expect(result).toBeUndefined()
    })

    it('does not report a request aborted by its caller', async () => {
      const controller = new AbortController()
      controller.abort()
      const mockFetch = vi.fn().mockRejectedValue(controller.signal.reason)

      const result = await fetchJobDetail(mockFetch, 'job1', controller.signal)

      expect(result).toBeUndefined()
      expect(console.error).not.toHaveBeenCalled()
    })
  })

  describe('extractWorkflow', () => {
    const validWorkflow = {
      version: 0.4,
      last_node_id: 1,
      last_link_id: 0,
      nodes: [],
      links: []
    }

    it('extracts and validates workflow from nested structure', async () => {
      const jobDetail = {
        ...createMockJob('job1', 'completed'),
        workflow: {
          extra_data: {
            extra_pnginfo: {
              workflow: validWorkflow
            }
          }
        }
      }

      const workflow = await extractWorkflow(jobDetail)

      expect(workflow).toEqual(validWorkflow)
    })

    it('returns undefined if workflow not present', async () => {
      const jobDetail = createMockJob('job1', 'completed')

      const workflow = await extractWorkflow(jobDetail)

      expect(workflow).toBeUndefined()
    })

    it('returns undefined for undefined input', async () => {
      const workflow = await extractWorkflow(undefined)

      expect(workflow).toBeUndefined()
    })

    it('returns undefined for invalid workflow and logs warning', async () => {
      const jobDetail = {
        ...createMockJob('job1', 'completed'),
        workflow: {
          extra_data: {
            extra_pnginfo: {
              workflow: { invalid: 'data' }
            }
          }
        }
      }

      const workflow = await extractWorkflow(jobDetail)

      expect(workflow).toBeUndefined()
      expect(console.warn).toHaveBeenCalledWith(
        '[extractWorkflow] Workflow validation failed:',
        expect.any(String)
      )
    })
  })

  describe('extractApiPrompt', () => {
    const apiPrompt = {
      '1': { class_type: 'KSampler', inputs: { seed: 1 } }
    }

    it('extracts the stored API graph when no workflow is embedded', () => {
      const jobDetail = {
        ...createMockJob('job1', 'completed'),
        workflow: { prompt: apiPrompt }
      }

      expect(extractApiPrompt(jobDetail)).toEqual(apiPrompt)
    })

    it('returns undefined when a workflow is embedded', () => {
      const jobDetail = {
        ...createMockJob('job1', 'completed'),
        workflow: {
          prompt: apiPrompt,
          extra_data: {
            extra_pnginfo: {
              workflow: {
                version: 0.4,
                last_node_id: 1,
                last_link_id: 0,
                nodes: [],
                links: []
              }
            }
          }
        }
      }

      expect(extractApiPrompt(jobDetail)).toBeUndefined()
    })

    it('returns undefined when the embedded workflow is a malformed empty string', () => {
      const jobDetail = {
        ...createMockJob('job1', 'completed'),
        workflow: {
          prompt: apiPrompt,
          extra_data: { extra_pnginfo: { workflow: '' } }
        }
      }

      expect(extractApiPrompt(jobDetail)).toBeUndefined()
    })

    it('returns undefined when the job stores no prompt', () => {
      const jobDetail = createMockJob('job1', 'completed')

      expect(extractApiPrompt(jobDetail)).toBeUndefined()
    })

    it('returns undefined for undefined input', () => {
      expect(extractApiPrompt(undefined)).toBeUndefined()
    })

    it('extracts the API graph when the job nulls out its workflow keys', () => {
      const jobDetail = {
        ...createMockJob('job1', 'completed'),
        workflow: {
          prompt: apiPrompt,
          extra_data: { extra_pnginfo: null }
        }
      }

      expect(extractApiPrompt(jobDetail)).toEqual(apiPrompt)
      expect(
        extractApiPrompt({
          ...createMockJob('job2', 'completed'),
          workflow: { prompt: apiPrompt, extra_data: null }
        })
      ).toEqual(apiPrompt)
    })
  })
  describe('PM-1150 — agent-submitted job round trip (synthetic fixture)', () => {
    const PM_1150_JOB_ID = '33a723f2-bf1f-4faf-9c42-1b83e2185601'
    const PM_1150_API_PROMPT = {
      '1': {
        class_type: 'CheckpointLoaderSimple',
        inputs: { ckpt_name: 'v1-5-pruned-emaonly.ckpt' },
        _meta: { title: 'Load Checkpoint' }
      },
      '2': {
        class_type: 'KSampler',
        inputs: {
          seed: 156680208700286,
          steps: 20,
          cfg: 8,
          sampler_name: 'euler',
          scheduler: 'normal',
          denoise: 1,
          model: ['1', 0],
          positive: ['1', 1],
          negative: ['1', 1],
          latent_image: ['1', 2]
        },
        _meta: { title: 'KSampler' }
      },
      '3': {
        class_type: 'SaveImage',
        inputs: { filename_prefix: 'ComfyUI', images: ['2', 0] },
        _meta: { title: 'Save Image' }
      }
    }

    function pm1150JobDetailJson() {
      return {
        ...createMockJob(PM_1150_JOB_ID, 'completed'),
        workflow_id: 'agent-service-workflow',
        outputs: {
          '3': {
            images: [
              {
                filename: 'agent_job_output.png',
                subfolder: '',
                type: 'output'
              }
            ]
          }
        },
        // No `extra_data` key at all — the fallback path this fixture covers.
        workflow: { prompt: PM_1150_API_PROMPT }
      }
    }

    it('parses workflow.prompt through the real zJobDetail schema and extracts it', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(pm1150JobDetailJson())
      })

      const jobDetail = await fetchJobDetail(mockFetch, PM_1150_JOB_ID)

      expect(jobDetail).toBeDefined()
      expect(extractApiPrompt(jobDetail)).toEqual(PM_1150_API_PROMPT)
    })
  })
  describe('fetchJobAssets', () => {
    function createAssetsResponse(
      jobId: string,
      assets: Record<string, unknown>[],
      hasMore = false,
      offset = 0
    ) {
      return {
        job_id: jobId,
        assets,
        pagination: {
          offset,
          limit: 500,
          total: assets.length,
          has_more: hasMore
        }
      }
    }

    it('fetches job assets with node context', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve(
            createAssetsResponse('job1', [
              {
                id: 'asset-1',
                name: 'a.png',
                hash: 'blake3:abc',
                preview_url: '/view/a.png',
                mime_type: 'image/png',
                size: 123,
                node_id: '9',
                output_key: 'images',
                output_index: 0,
                created_at: '2025-01-01T00:00:00.000Z'
              }
            ])
          )
      })

      const { assets, complete } = await fetchJobAssets(mockFetch, 'job1')

      expect(mockFetch).toHaveBeenCalledWith(
        '/jobs/job1/assets?limit=500&offset=0'
      )
      expect(assets).toHaveLength(1)
      expect(assets[0].id).toBe('asset-1')
      expect(assets[0].node_id).toBe('9')
      expect(assets[0].output_index).toBe(0)
      expect(complete).toBe(true)
    })

    it('accepts null node context fields', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve(
            createAssetsResponse('job1', [
              {
                id: 'asset-1',
                name: 'a.png',
                node_id: null,
                output_key: null,
                output_index: null,
                created_at: '2025-01-01T00:00:00.000Z'
              }
            ])
          )
      })

      const { assets, complete } = await fetchJobAssets(mockFetch, 'job1')

      expect(assets).toHaveLength(1)
      expect(assets[0].node_id).toBeNull()
      expect(complete).toBe(true)
    })

    it('accepts null hash, preview_url, mime_type, size, and created_at fields', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve(
            createAssetsResponse('job1', [
              {
                id: 'asset-1',
                name: 'a.png',
                hash: null,
                preview_url: null,
                mime_type: null,
                size: null,
                created_at: null
              }
            ])
          )
      })

      const { assets, complete } = await fetchJobAssets(mockFetch, 'job1')

      expect(assets).toHaveLength(1)
      expect(assets[0].id).toBe('asset-1')
      expect(complete).toBe(true)
    })

    it('paginates until has_more is false', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve(
              createAssetsResponse(
                'job1',
                [{ id: 'a1', name: 'a.png', created_at: 't' }],
                true,
                0
              )
            )
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve(
              createAssetsResponse(
                'job1',
                [{ id: 'a2', name: 'b.png', created_at: 't' }],
                false,
                1
              )
            )
        })

      const { assets, complete } = await fetchJobAssets(mockFetch, 'job1')

      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(mockFetch).toHaveBeenNthCalledWith(
        2,
        '/jobs/job1/assets?limit=500&offset=1'
      )
      expect(assets.map((a) => a.id)).toEqual(['a1', 'a2'])
      expect(complete).toBe(true)
    })

    it('returns empty array and logs the status on non-ok response', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ ok: false, status: 404 })

      const { assets, complete } = await fetchJobAssets(mockFetch, 'job1')

      expect(assets).toEqual([])
      expect(complete).toBe(false)
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('404'))
    })

    it('accepts an envelope without job_id, offset, limit, or asset created_at', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            assets: [{ id: 'asset-1', name: 'a.png' }],
            pagination: { total: 1, has_more: false }
          })
      })

      const { assets, complete } = await fetchJobAssets(mockFetch, 'job1')

      expect(assets.map((a) => a.id)).toEqual(['asset-1'])
      expect(complete).toBe(true)
    })

    it('stops after one page when pagination is absent', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            assets: [{ id: 'asset-1', name: 'a.png', created_at: 't' }]
          })
      })

      const { assets, complete } = await fetchJobAssets(mockFetch, 'job1')

      expect(mockFetch).toHaveBeenCalledTimes(1)
      expect(assets).toHaveLength(1)
      expect(complete).toBe(true)
    })

    it('returns empty array on error', async () => {
      const mockFetch = vi.fn().mockRejectedValue(new Error('Network error'))

      const { assets, complete } = await fetchJobAssets(mockFetch, 'job1')

      expect(assets).toEqual([])
      expect(complete).toBe(false)
    })

    it('stops at the page cap when the server always reports has_more', async () => {
      const mockFetch = vi.fn().mockImplementation((url: string) => {
        const offset = Number(
          new URL(url, 'http://x').searchParams.get('offset')
        )
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve(
              createAssetsResponse(
                'job1',
                [{ id: `a${offset}`, name: `${offset}.png`, created_at: 't' }],
                true,
                offset
              )
            )
        })
      })

      const { assets, complete } = await fetchJobAssets(mockFetch, 'job1')

      expect(mockFetch).toHaveBeenCalledTimes(20)
      expect(assets).toHaveLength(20)
      expect(complete).toBe(false)
      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining('20-page cap')
      )
    })

    it('reports incomplete when a later page fails mid-pagination', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve(
              createAssetsResponse(
                'job1',
                [{ id: 'a1', name: 'a.png', created_at: 't' }],
                true,
                0
              )
            )
        })
        .mockResolvedValueOnce({ ok: false, status: 503 })

      const { assets, complete } = await fetchJobAssets(mockFetch, 'job1')

      expect(assets.map((a) => a.id)).toEqual(['a1'])
      expect(complete).toBe(false)
    })

    it('warns when has_more is true but the page is empty', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(createAssetsResponse('job1', [], true, 0))
      })

      const { assets, complete } = await fetchJobAssets(mockFetch, 'job1')

      expect(assets).toEqual([])
      expect(complete).toBe(false)
      expect(mockFetch).toHaveBeenCalledTimes(1)
      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining('has_more with an empty page')
      )
    })
  })
})
