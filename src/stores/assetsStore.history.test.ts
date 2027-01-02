import { ComfyApi } from '@comfyorg/api-client/ComfyApi'
import { clearJobsAuthBackoff } from '@comfyorg/api-client/jobs/jobsAuthBackoff'
import type { JobDetail, JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { effectScope, nextTick, toValue } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useJobOutputHistory } from '@/platform/assets/composables/useJobOutputHistory'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { getJobDetail } from '@/platform/queue/services/jobOutputCache'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useOutputHistory } from '@/renderer/extensions/linearMode/useOutputHistory'
import { api } from '@/scripts/api'
import { useAppModeStore } from '@/stores/appModeStore'
import { useExecutionStore } from '@/stores/executionStore'

vi.mock(import('@/scripts/api'))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@comfyorg/telemetry/reportError'))

function createDeferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolveFn) => {
    resolve = resolveFn
  })
  return { promise, resolve }
}

describe('assetsStore - resolved history outputs', () => {
  async function refreshHistory(
    store: ReturnType<typeof useAssetsStore>,
    times: number,
    beforeRefresh?: (index: number) => void,
  ) {
    for (let i = 0; i < times; i++) {
      beforeRefresh?.(i)
      await store.outputAssets.loadNew()
    }
  }

  beforeEach(() => {
    vi.mocked(fetch).mockImplementation(async () => new Response('[]'))
  })

  function job(id: string): JobListItem {
    return {
      id,
      status: 'completed',
      create_time: 1700000000000,
      execution_start_time: 1700000000000,
      priority: 0,
      outputs_count: 2,
      previewable_outputs_count: 2,
      preview_output: {
        filename: `${id}-a.png`,
        mediaType: 'images',
        nodeId: '1',
        subfolder: '',
        type: 'output',
      },
    }
  }

  function detail(id: string): JobDetail {
    return {
      ...job(id),
      outputs: {
        '1': {
          images: [
            { filename: `${id}-a.png`, subfolder: '', type: 'output' },
            { filename: `${id}-b.png`, subfolder: '', type: 'output' },
          ],
        },
      },
    }
  }

  it('resolves a full page with bounded concurrency and reuses it across equivalent snapshots', async () => {
    const versionedJob = (id: string) => ({ ...job(id), output_revision: id })
    let jobs = Array.from({ length: 200 }, (_, index) =>
      versionedJob(`page-${index}`),
    )
    let active = 0
    let peak = 0
    vi.mocked(api.getHistory).mockImplementation(async () =>
      structuredClone(jobs),
    )
    const client = new ComfyApi({
      isCloud: false,
      featureFlagOverride: () => undefined,
      onFreeMemory: () => {},
    })
    vi.mocked(api.getJobOutputDescriptors).mockImplementation(
      client.getJobOutputDescriptors.bind(client),
    )
    const request = vi
      .spyOn(client, 'fetchApi')
      .mockImplementation(async (url) => {
        const match = /^\/jobs\/([^/]+)\/outputs$/.exec(url)
        assert(match?.[1], url)
        const id = match[1]
        active++
        peak = Math.max(peak, active)
        await Promise.resolve()
        active--
        return Response.json({
          id,
          output_revision: id,
          outputs: detail(id).outputs,
        })
      })

    const store = useAssetsStore()
    await vi.waitFor(() =>
      expect(toValue(store.flatOutputAssets.items)).toHaveLength(400),
    )
    expect(request).toHaveBeenCalledTimes(200)
    expect(peak).toBe(2)
    const initialItems = toValue(store.outputAssets.items)
    const first = initialItems[0]
    const firstChild = toValue(store.flatOutputAssets.items)[0]

    await refreshHistory(store, 12)
    expect(request).toHaveBeenCalledTimes(200)
    expect(toValue(store.outputAssets.items)).toBe(initialItems)
    expect(toValue(store.outputAssets.items)[0]).toBe(first)
    expect(toValue(store.flatOutputAssets.items)[0]).toBe(firstChild)

    jobs = [versionedJob('new-completion'), ...jobs.slice(0, -1)]
    await store.outputAssets.loadNew()
    await vi.waitFor(() =>
      expect(toValue(store.flatOutputAssets.items)[0]?.name).toBe(
        'new-completion-b.png',
      ),
    )
    expect(request).toHaveBeenCalledTimes(201)
    expect(toValue(store.flatOutputAssets.items)[2]).toBe(firstChild)
  })

  it('applies timing changes locally and refetches only when output metadata changes', async () => {
    const original = job('updated')
    let current = original
    let details = detail(original.id)
    vi.mocked(api.getHistory).mockImplementation(async () => [
      structuredClone(current),
    ])
    vi.mocked(api.getJobDetail).mockImplementation(async () =>
      structuredClone(details),
    )
    const store = useAssetsStore()
    await vi.waitFor(() =>
      expect(toValue(store.flatOutputAssets.items)).toHaveLength(2),
    )

    current = { ...original, execution_end_time: original.create_time + 6000 }
    await store.outputAssets.loadNew()
    expect(
      toValue(store.flatOutputAssets.items)[0]?.user_metadata
        ?.executionTimeInSeconds,
    ).toBe(6)
    expect(api.getJobDetail).toHaveBeenCalledTimes(1)

    const preview = {
      ...original.preview_output!,
      filename: 'changed-a.png',
      subfolder: 'new-folder',
    }
    current = { ...current, preview_output: preview }
    details = {
      ...details,
      outputs: {
        '1': { images: [preview, { ...preview, filename: 'changed-b.png' }] },
      },
    }
    await store.outputAssets.loadNew()
    await vi.waitFor(() =>
      expect(
        toValue(store.flatOutputAssets.items).map(({ name }) => name),
      ).toEqual(['changed-b.png', 'changed-a.png']),
    )
    expect(api.getJobDetail).toHaveBeenCalledTimes(2)
  })

  it('refreshes server deletion permission without refetching resolved outputs', async () => {
    let current: JobListItem = { ...job('permission'), can_delete: true }
    vi.mocked(api.getHistory).mockImplementation(async () => [
      structuredClone(current),
    ])
    vi.mocked(api.getJobDetail).mockResolvedValue(detail(current.id))
    const store = useAssetsStore()
    await vi.waitFor(() =>
      expect(toValue(store.flatOutputAssets.items)).toHaveLength(2),
    )

    const parent = () => toValue(store.outputAssets.items)[0]
    const initial = parent()
    expect(initial.user_metadata?.can_delete).toBe(true)
    expect(api.getJobDetail).toHaveBeenCalledTimes(1)

    async function checkPermission(canDelete: boolean | undefined) {
      const previous = parent()
      current = { ...current, can_delete: canDelete }
      await store.outputAssets.loadNew()
      expect(parent()).not.toBe(previous)
      expect(parent().user_metadata?.can_delete).toBe(canDelete)
      expect(toValue(store.flatOutputAssets.items)).toHaveLength(2)
      expect(api.getJobDetail).toHaveBeenCalledTimes(1)

      const refreshed = parent()
      await store.outputAssets.loadNew()
      expect(parent()).toBe(refreshed)
    }
    await checkPermission(false)
    await checkPermission(undefined)
    await checkPermission(true)
  })

  it('refreshes reordered children when a job is republished with the same preview', async () => {
    const initial = { ...job('republished'), output_revision: 'first' }
    let current = initial
    const saved = detail(initial.id).outputs?.['1']?.images ?? []
    vi.mocked(api.getHistory).mockImplementation(async () => [current])
    vi.mocked(api.getJobOutputDescriptors).mockImplementation(
      async (_id, _signal, revision) => ({
        '1': { images: revision === 'first' ? saved : [...saved].reverse() },
      }),
    )
    const store = useAssetsStore()
    const names = () =>
      toValue(store.flatOutputAssets.items).map(({ name }) => name)
    await vi.waitFor(() =>
      expect(names()).toEqual(['republished-b.png', 'republished-a.png']),
    )

    current = { ...initial, output_revision: 'second' }
    await store.outputAssets.loadNew()
    await vi.waitFor(() =>
      expect(names()).toEqual(['republished-a.png', 'republished-b.png']),
    )
    expect(api.getJobOutputDescriptors).toHaveBeenCalledTimes(2)
  })

  it('caches a complete response whose text and other outputs do not become files', async () => {
    vi.mocked(api.getHistory).mockResolvedValue([
      { ...job('mixed'), previewable_outputs_count: 3 },
    ])
    const images = detail('mixed').outputs?.['1']?.images
    vi.mocked(api.getJobOutputDescriptors).mockResolvedValue({
      '1': { images },
      '2': {
        text: ['inline description'],
        '3d': [{ filename: 'shape.custom' }],
      },
    })
    const store = useAssetsStore()
    await vi.waitFor(() =>
      expect(
        toValue(store.flatOutputAssets.items).map(({ name }) => name),
      ).toEqual(['mixed-b.png', 'mixed-a.png']),
    )
    await refreshHistory(store, 10)
    expect(api.getJobOutputDescriptors).toHaveBeenCalledTimes(1)
  })

  it('keeps the preview and retries when resolved outputs omit it', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(10_000)
    vi.mocked(api.getHistory).mockResolvedValue([job('contradicted')])
    vi.mocked(api.getJobOutputDescriptors)
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({
        '1': {
          images: detail('contradicted').outputs?.['1']?.images?.slice(0, 1),
        },
      })
      .mockResolvedValue(detail('contradicted').outputs)
    const store = useAssetsStore()
    const names = () =>
      toValue(store.flatOutputAssets.items).map(({ name }) => name)
    await vi.waitFor(() =>
      expect(api.getJobOutputDescriptors).toHaveBeenCalledTimes(1),
    )
    await store.outputAssets.loadNew()
    expect(names()).toEqual(['contradicted-a.png'])
    expect(api.getJobOutputDescriptors).toHaveBeenCalledTimes(1)

    clock.mockReturnValue(11_000)
    await store.outputAssets.loadNew()
    await vi.waitFor(() =>
      expect(api.getJobOutputDescriptors).toHaveBeenCalledTimes(2),
    )
    expect(names()).toEqual(['contradicted-a.png'])

    clock.mockReturnValue(13_000)
    await store.outputAssets.loadNew()
    await vi.waitFor(() =>
      expect(names()).toEqual(['contradicted-b.png', 'contradicted-a.png']),
    )
    await refreshHistory(store, 5)
    expect(api.getJobOutputDescriptors).toHaveBeenCalledTimes(3)
  })

  it.for([
    { kind: 'HTTP error', response: () => new Response(null, { status: 503 }) },
    { kind: 'invalid detail', response: () => Response.json({ id: 'legacy' }) },
    {
      kind: 'network error',
      response: () => Promise.reject(new TypeError('offline')),
    },
  ])(
    'reports a legacy $kind once per publication and retries',
    async ({ response }) => {
      const client = new ComfyApi({
        isCloud: false,
        featureFlagOverride: () => undefined,
        onFreeMemory: () => {},
      })
      vi.spyOn(client, 'getServerFeature').mockReturnValue(false)
      const request = vi
        .spyOn(client, 'fetchApi')
        .mockImplementation(async () => response())
      vi.mocked(api.getJobOutputDescriptors).mockImplementation(
        client.getJobOutputDescriptors.bind(client),
      )
      vi.mocked(api.getHistory).mockResolvedValue([job('legacy')])
      const store = useAssetsStore()
      await vi.waitFor(() => expect(reportError).toHaveBeenCalledTimes(1))
      await vi.advanceTimersByTimeAsync(60_000)
      await store.outputAssets.loadNew()
      await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2))
      await vi.advanceTimersByTimeAsync(1)
      expect(reportError).toHaveBeenCalledTimes(1)
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({ errorType: 'failure_loading_job_history' }),
      )
    },
  )

  it('releases stalled descriptor attempts so another job can load', async () => {
    vi.mocked(api.getHistory).mockResolvedValue([
      job('stalled-a'),
      job('stalled-b'),
      job('ready'),
    ])
    vi.mocked(api.getJobOutputDescriptors).mockImplementation(async (id) => {
      if (id.startsWith('stalled')) return new Promise<never>(() => {})
      return detail(id).outputs
    })
    const store = useAssetsStore()
    await vi.waitFor(() =>
      expect(api.getJobOutputDescriptors).toHaveBeenCalledTimes(2),
    )
    await vi.advanceTimersByTimeAsync(30_000)
    await vi.waitFor(() =>
      expect(api.getJobOutputDescriptors).toHaveBeenCalledTimes(3),
    )
    expect(
      vi.mocked(api.getJobOutputDescriptors).mock.calls[0][1]?.aborted,
    ).toBe(true)
    expect(
      vi.mocked(api.getJobOutputDescriptors).mock.calls[1][1]?.aborted,
    ).toBe(true)
    await vi.waitFor(() =>
      expect(
        toValue(store.flatOutputAssets.items).map(({ name }) => name),
      ).toContain('ready-b.png'),
    )
  })

  it('backs off unavailable output requests and resumes without refetching complete jobs', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(10_000)
    vi.mocked(api.getHistory).mockImplementation(async () => [
      job('unavailable'),
      job('complete'),
    ])
    vi.mocked(api.getJobDetail).mockImplementation(async (id) => {
      if (id === 'unavailable' && Date.now() < 13_000) return undefined
      return detail(id)
    })
    const store = useAssetsStore()
    await vi.waitFor(() =>
      expect(
        toValue(store.flatOutputAssets.items).map(({ name }) => name),
      ).toEqual(['unavailable-a.png', 'complete-b.png', 'complete-a.png']),
    )
    await refreshHistory(store, 10)
    expect(api.getJobDetail).toHaveBeenCalledTimes(2)
    clock.mockReturnValue(11_000)
    await store.outputAssets.loadNew()
    await vi.waitFor(() => expect(api.getJobDetail).toHaveBeenCalledTimes(3))
    clock.mockReturnValue(12_999)
    await store.outputAssets.loadNew()
    expect(api.getJobDetail).toHaveBeenCalledTimes(3)
    clock.mockReturnValue(13_000)
    await store.outputAssets.loadNew()
    await vi.waitFor(() =>
      expect(toValue(store.flatOutputAssets.items)).toHaveLength(4),
    )
    expect(api.getJobDetail).toHaveBeenCalledTimes(4)
  })

  it('aborts removed jobs and ignores a late completion after the same ID returns', async () => {
    let resolveFirst!: (result: JobDetail) => void
    const first = new Promise<JobDetail>((resolve) => {
      resolveFirst = resolve
    })
    let current: JobListItem[] = [job('returning')]
    vi.mocked(api.getHistory).mockImplementation(async () => current)
    vi.mocked(api.getJobDetail)
      .mockReturnValueOnce(first)
      .mockResolvedValueOnce(detail('returning'))
    const store = useAssetsStore()
    await vi.waitFor(() => expect(api.getJobDetail).toHaveBeenCalledTimes(1))
    void store.outputAssets.loadNew()
    await store.outputAssets.loadNew()
    expect(api.getJobDetail).toHaveBeenCalledTimes(1)

    current = []
    await store.outputAssets.invalidate()
    expect(vi.mocked(api.getJobDetail).mock.calls[0]?.[1]?.aborted).toBe(true)
    expect(toValue(store.flatOutputAssets.items)).toEqual([])

    current = [job('returning')]
    await store.outputAssets.loadNew()
    await vi.waitFor(() =>
      expect(toValue(store.flatOutputAssets.items)).toHaveLength(2),
    )

    resolveFirst({
      ...detail('returning'),
      outputs: {
        '1': {
          images: [
            { filename: 'returning-a.png', subfolder: '', type: 'output' },
            { filename: 'stale.png', subfolder: '', type: 'output' },
          ],
        },
      },
    })
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(
      toValue(store.flatOutputAssets.items).map(({ name }) => name),
    ).toEqual(['returning-b.png', 'returning-a.png'])
  })

  it('preserves the loaded local history window through pagination, refresh and deletion', async () => {
    let jobs = Array.from({ length: 205 }, (_, i) => job(`paged-${i}`))
    vi.mocked(api.getHistory).mockImplementation(
      async (limit = 200, { offset = 0 } = {}) =>
        structuredClone(jobs.slice(offset, offset + limit)),
    )
    vi.mocked(api.getJobDetail).mockImplementation(async (id) => detail(id))
    const store = useAssetsStore()
    await vi.waitFor(() =>
      expect(toValue(store.outputAssets.items)).toHaveLength(200),
    )
    expect(await store.outputAssets.loadMore()).toBe(true)
    await vi.waitFor(() =>
      expect(toValue(store.flatOutputAssets.items)).toHaveLength(410),
    )

    await store.outputAssets.loadNew()
    expect(api.getHistory).toHaveBeenLastCalledWith(200, {
      offset: 0,
      throwOnError: true,
    })
    expect(toValue(store.outputAssets.items)).toHaveLength(205)

    jobs = jobs.filter(({ id }) => id !== 'paged-204')
    await store.outputAssets.invalidate()
    expect(toValue(store.outputAssets.items)).toHaveLength(204)
    expect(toValue(store.flatOutputAssets.items)).toHaveLength(408)
    expect(api.getJobDetail).toHaveBeenCalledTimes(205)
  })

  it('revalidates a retained suffix before loading the next page', async () => {
    let jobs = Array.from({ length: 450 }, (_, i) => ({
      ...job(`offset-${i}`),
      outputs_count: 1,
      previewable_outputs_count: 1,
    }))
    vi.mocked(api.getHistory).mockImplementation(
      async (limit = 200, { offset = 0 } = {}) =>
        structuredClone(jobs.slice(offset, offset + limit)),
    )
    const store = useAssetsStore()
    await vi.waitFor(() =>
      expect(toValue(store.outputAssets.items)).toHaveLength(200),
    )
    expect(await store.outputAssets.loadMore()).toBe(true)
    jobs = jobs.filter(({ id }) => id !== 'offset-300')
    await store.outputAssets.loadNew()
    expect(await store.outputAssets.loadMore()).toBe(true)
    expect(toValue(store.outputAssets.items).map(({ id }) => id)).toEqual(
      jobs.map(({ id }) => id),
    )
    expect(api.getHistory).toHaveBeenLastCalledWith(200, {
      offset: 400,
      throwOnError: true,
    })
  })

  it('reopens pagination when an older job finishes after the tail was exhausted', async () => {
    let jobs = Array.from({ length: 205 }, (_, i) => ({
      ...job(`paged-${i}`),
      outputs_count: 1,
      previewable_outputs_count: 1,
    }))
    vi.mocked(api.getHistory).mockImplementation(
      async (limit = 200, { offset = 0 } = {}) =>
        jobs.slice(offset, offset + limit),
    )
    const store = useAssetsStore()
    await vi.waitFor(() =>
      expect(toValue(store.outputAssets.items)).toHaveLength(200),
    )
    expect(await store.outputAssets.loadMore()).toBe(true)
    expect(toValue(store.outputAssets.hasMore)).toBe(false)

    jobs = [
      ...jobs,
      {
        ...job('older-completion'),
        outputs_count: 1,
        previewable_outputs_count: 1,
      },
    ]
    await store.outputAssets.loadNew()
    expect(toValue(store.outputAssets.hasMore)).toBe(true)
    expect(await store.outputAssets.loadMore()).toBe(true)
    expect(toValue(store.outputAssets.items).at(-1)?.id).toBe(
      'older-completion',
    )
  })

  it('awaits the new workspace window when invalidating during a previous refresh', async () => {
    const row = {
      ...job('reloaded'),
      outputs_count: 1,
      previewable_outputs_count: 1,
    }
    const workspace = useTeamWorkspaceStore()
    const initial = createDeferred<JobListItem[]>()
    const current = createDeferred<JobListItem[]>()
    vi.mocked(api.getHistory)
      .mockResolvedValueOnce([])
      .mockReturnValueOnce(initial.promise)
      .mockReturnValue(current.promise)
    const store = useAssetsStore()
    await vi.waitFor(() =>
      expect(toValue(store.outputAssets.isLoading)).toBe(false),
    )
    const previousRefresh = store.outputAssets.loadNew()
    await vi.waitFor(() => expect(api.getHistory).toHaveBeenCalledTimes(2))

    Object.assign(workspace, { activeWorkspaceId: 'target-workspace' })
    const refresh = store.outputAssets.invalidate()
    let settled = false
    void refresh.then(() => {
      settled = true
    })
    initial.resolve([job('stale')])
    await previousRefresh
    expect(settled).toBe(false)
    current.resolve([row])
    await refresh

    expect(toValue(store.outputAssets.items).map(({ id }) => id)).toEqual([
      'reloaded',
    ])
  })

  it('waits for the replacement window if the workspace changes during invalidation', async () => {
    const workspace = useTeamWorkspaceStore()
    const previous = createDeferred<JobListItem[]>()
    const current = createDeferred<JobListItem[]>()
    vi.mocked(api.getHistory)
      .mockResolvedValueOnce([])
      .mockReturnValueOnce(previous.promise)
      .mockReturnValue(current.promise)
    const store = useAssetsStore()
    await vi.waitFor(() =>
      expect(toValue(store.outputAssets.isLoading)).toBe(false),
    )
    const settled = vi.fn()
    const pending = store.outputAssets.invalidate().then(settled)
    await vi.waitFor(() => expect(api.getHistory).toHaveBeenCalledTimes(2))
    Object.assign(workspace, { activeWorkspaceId: 'target-workspace' })
    await vi.waitFor(() => expect(api.getHistory).toHaveBeenCalledTimes(3))
    previous.resolve([job('obsolete')])
    await vi.advanceTimersByTimeAsync(1)
    expect(settled).not.toHaveBeenCalled()
    current.resolve([job('current')])
    await pending
    expect(toValue(store.outputAssets.items).map(({ id }) => id)).toEqual([
      'current',
    ])
    expect(api.getHistory).toHaveBeenCalledTimes(3)
  })

  it('isolates retained history and in-flight pagination across project switches', async () => {
    const row = (id: string) => ({
      ...job(id),
      outputs_count: 1,
      previewable_outputs_count: 1,
    })
    const oldPage = createDeferred<JobListItem[]>()
    vi.mocked(api.getHistory)
      .mockResolvedValueOnce(
        Array.from({ length: 200 }, (_, i) => row(`old-${i}`)),
      )
      .mockReturnValueOnce(oldPage.promise)
      .mockResolvedValue([row('new-project')])
    const scope = effectScope()
    onTestFinished(() => {
      scope.stop()
      setSelectedProjectId(undefined)
    })
    const history = scope.run(useJobOutputHistory)
    assert(history)
    await history.loadMore()
    expect(toValue(history.items)).toHaveLength(200)
    const previousPagination = history.loadMore()
    await vi.waitFor(() => expect(api.getHistory).toHaveBeenCalledTimes(2))

    setSelectedProjectId('history-test-project')
    expect(toValue(history.items)).toEqual([])
    await history.invalidate()
    expect(toValue(history.items).map(({ id }) => id)).toEqual(['new-project'])

    oldPage.resolve([row('stale-tail')])
    expect(await previousPagination).toBe(false)
    expect(toValue(history.items).map(({ id }) => id)).toEqual(['new-project'])
  })

  it('uses the creation time for a replacement without execution timing', async () => {
    let current = {
      ...job('reused'),
      execution_start_time: null,
      output_revision: 'first',
      outputs_count: 1,
      previewable_outputs_count: 1,
    }
    vi.mocked(api.getHistory).mockImplementation(async () => [current])
    const store = useAssetsStore()
    await vi.waitFor(() =>
      expect(toValue(store.outputAssets.items)).toHaveLength(1),
    )
    current = {
      ...current,
      create_time: current.create_time + 6000,
      output_revision: 'second',
    }
    await store.outputAssets.loadNew()
    expect(toValue(store.outputAssets.items)[0].created_at).toBe(
      new Date(current.create_time).toISOString(),
    )
  })

  it('keeps the loaded local history depth fixed across completion refreshes', async () => {
    let jobs = Array.from({ length: 450 }, (_, i) => job(`depth-${i}`))
    vi.mocked(api.getHistory).mockImplementation(
      async (limit = 200, { offset = 0 } = {}) =>
        structuredClone(jobs.slice(offset, offset + limit)),
    )
    vi.mocked(api.getJobDetail).mockImplementation(async (id) => detail(id))
    const store = useAssetsStore()
    await vi.waitFor(() =>
      expect(toValue(store.outputAssets.items)).toHaveLength(200),
    )
    expect(await store.outputAssets.loadMore()).toBe(true)
    expect(toValue(store.outputAssets.items)).toHaveLength(400)

    await refreshHistory(store, 120, (i) => {
      jobs = [job(`new-${i}`), ...jobs]
    })
    expect(toValue(store.outputAssets.items)).toHaveLength(400)
    expect(toValue(store.outputAssets.items)[0].id).toBe('new-119')
    expect(toValue(store.outputAssets.hasMore)).toBe(true)

    await store.outputAssets.invalidate()
    expect(api.getHistory).toHaveBeenLastCalledWith(400, {
      offset: 0,
      throwOnError: true,
    })

    expect(await store.outputAssets.loadMore()).toBe(true)
    expect(api.getHistory).toHaveBeenLastCalledWith(200, {
      offset: 400,
      throwOnError: true,
    })
    expect(toValue(store.outputAssets.items)).toHaveLength(570)
    expect(toValue(store.outputAssets.hasMore)).toBe(false)
  })

  it('retains resolved children through a failed refresh and replaces them on recovery', async () => {
    vi.mocked(api.getHistory)
      .mockResolvedValueOnce([job('retained')])
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce([job('replacement')])
    vi.mocked(api.getJobDetail)
      .mockResolvedValueOnce(detail('retained'))
      .mockResolvedValueOnce(detail('replacement'))
    const store = useAssetsStore()
    await vi.waitFor(() =>
      expect(
        toValue(store.flatOutputAssets.items).map(({ name }) => name),
      ).toEqual(['retained-b.png', 'retained-a.png']),
    )

    await store.outputAssets.invalidate()

    expect(toValue(store.outputAssets.items).map(({ id }) => id)).toEqual([
      'retained',
    ])
    expect(
      toValue(store.flatOutputAssets.items).map(({ name }) => name),
    ).toEqual(['retained-b.png', 'retained-a.png'])
    expect(toValue(store.allAssets.items).map(({ name }) => name)).toEqual([
      'retained-b.png',
      'retained-a.png',
    ])

    await store.outputAssets.invalidate()

    await vi.waitFor(() =>
      expect(
        toValue(store.flatOutputAssets.items).map(({ name }) => name),
      ).toEqual(['replacement-b.png', 'replacement-a.png']),
    )
  })

  it('retains App history through an HTTP failure and accepts a successful empty refresh', async () => {
    Object.assign(useFeatureFlags().flags, { assetsEnabled: true })
    const client = new ComfyApi({
      isCloud: false,
      featureFlagOverride: () => undefined,
      onFreeMemory: () => {},
    })
    vi.mocked(api.getHistory).mockImplementation((limit, options) =>
      client.getHistory(limit, options),
    )
    vi.spyOn(client, 'fetchApi')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            jobs: [job('retained')],
            pagination: { total: 1, offset: 0, limit: 200, has_more: false },
          }),
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            jobs: [],
            pagination: { total: 0, offset: 0, limit: 200, has_more: false },
          }),
        ),
      )
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const history = scope.run(useJobOutputHistory)
    assert(history)
    await history.loadMore()

    await history.invalidate()

    expect(toValue(history.items).map(({ id }) => id)).toEqual(['retained'])

    await history.invalidate()

    expect(toValue(history.items)).toEqual([])
  })

  it('retains history through an auth failure and reports only the first', async () => {
    clearJobsAuthBackoff()
    const client = new ComfyApi({
      isCloud: false,
      featureFlagOverride: () => undefined,
      onFreeMemory: () => {},
    })
    vi.mocked(api.getHistory).mockImplementation((limit, options) =>
      client.getHistory(limit, options),
    )
    const fetchApi = vi
      .spyOn(client, 'fetchApi')
      .mockResolvedValueOnce(
        Response.json({
          jobs: [job('retained')],
          pagination: { total: 1, offset: 0, limit: 200, has_more: false },
        }),
      )
      .mockResolvedValue(new Response(null, { status: 401 }))
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const history = scope.run(useJobOutputHistory)
    assert(history)
    await history.loadMore()

    await history.invalidate()
    await history.invalidate()

    expect(fetchApi).toHaveBeenCalledTimes(2)
    expect(toValue(history.items).map(({ id }) => id)).toEqual(['retained'])
    expect(reportError).toHaveBeenCalledOnce()
  })

  it('retains both jobs when a second completion arrives during a refresh', async () => {
    let resolvePending: ((jobs: JobListItem[]) => void) | undefined
    const pending = new Promise<JobListItem[]>((resolve) => {
      resolvePending = resolve
    })
    vi.mocked(api.getHistory)
      .mockResolvedValueOnce([])
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce([job('second'), job('first')])
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const history = scope.run(useJobOutputHistory)
    assert(history)
    await history.loadMore()

    api.dispatchCustomEvent('execution_success', {
      prompt_id: 'first',
      timestamp: 1,
    })
    await nextTick()
    api.dispatchCustomEvent('execution_success', {
      prompt_id: 'second',
      timestamp: 2,
    })
    assert(resolvePending)
    resolvePending([job('first')])

    await vi.waitFor(() =>
      expect(toValue(history.items).map(({ id }) => id)).toEqual([
        'second',
        'first',
      ]),
    )
  })

  it('recovers missing outputs when a refreshed job keeps the same ID', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(10_000)
    vi.mocked(api.getHistory).mockResolvedValue([job('recovered')])
    vi.mocked(api.getJobDetail)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(detail('recovered'))
    const store = useAssetsStore()
    await vi.waitFor(() =>
      expect(
        toValue(store.flatOutputAssets.items).map(({ name }) => name),
      ).toEqual(['recovered-a.png']),
    )

    clock.mockReturnValue(11_000)
    await store.outputAssets.invalidate()

    await vi.waitFor(() =>
      expect(
        toValue(store.flatOutputAssets.items).map(({ name }) => name),
      ).toEqual(['recovered-b.png', 'recovered-a.png']),
    )
  })

  it('retains known children when refreshed detail is unavailable after eviction', async () => {
    vi.mocked(api.getHistory).mockResolvedValue([job('known')])
    vi.mocked(api.getJobDetail).mockImplementation(async (id) => detail(id))
    const store = useAssetsStore()
    await vi.waitFor(() =>
      expect(
        toValue(store.flatOutputAssets.items).map(({ name }) => name),
      ).toEqual(['known-b.png', 'known-a.png']),
    )
    await Promise.all(
      Array.from({ length: 110 }, (_, index) =>
        getJobDetail(`evicted-${index}`),
      ),
    )
    vi.mocked(api.getJobDetail).mockResolvedValue(undefined)

    await store.outputAssets.invalidate()
    await vi.advanceTimersByTimeAsync(0)

    expect(
      toValue(store.flatOutputAssets.items).map(({ name }) => name),
    ).toEqual(['known-b.png', 'known-a.png'])
  })

  it('keeps children from independently completed jobs with their parent timestamps', async () => {
    let finishFirst!: (value: JobDetail) => void
    let finishSecond!: (value: JobDetail) => void
    const first = new Promise<JobDetail>((resolve) => {
      finishFirst = resolve
    })
    const second = new Promise<JobDetail>((resolve) => {
      finishSecond = resolve
    })
    vi.mocked(api.getHistory).mockResolvedValueOnce([
      { ...job('first'), execution_start_time: 1700003600000 },
      job('second'),
    ])
    vi.mocked(api.getJobDetail)
      .mockReturnValueOnce(first)
      .mockReturnValueOnce(second)
    const store = useAssetsStore()
    await vi.waitFor(() => expect(api.getJobDetail).toHaveBeenCalledTimes(2))

    finishSecond(detail('second'))
    await vi.waitFor(() =>
      expect(
        toValue(store.flatOutputAssets.items).map(({ name }) => name),
      ).toEqual(['first-a.png', 'second-b.png', 'second-a.png']),
    )
    finishFirst(detail('first'))

    await vi.waitFor(() =>
      expect(
        toValue(store.flatOutputAssets.items).map(({ name }) => name),
      ).toEqual(['first-b.png', 'first-a.png', 'second-b.png', 'second-a.png']),
    )
    expect(
      toValue(store.flatOutputAssets.items).map(({ created_at }) => created_at),
    ).toEqual([
      '2023-11-14T23:13:20.000Z',
      '2023-11-14T23:13:20.000Z',
      '2023-11-14T22:13:20.000Z',
      '2023-11-14T22:13:20.000Z',
    ])
    expect(
      new Set(toValue(store.flatOutputAssets.items).map(({ id }) => id)).size,
    ).toBe(4)
  })

  it('recovers inline text in App history when the asset API has no files', async () => {
    Object.assign(useFeatureFlags().flags, { assetsEnabled: true })
    vi.mocked(api.fetchApi).mockImplementation(
      async () =>
        new Response(JSON.stringify({ assets: [], total: 0, has_more: false })),
    )
    vi.mocked(api.getHistory).mockResolvedValueOnce([
      {
        ...job('text-job'),
        outputs_count: 1,
        previewable_outputs_count: 1,
        preview_output: {
          nodeId: '1',
          mediaType: 'text',
          content: 'Recovered inline text',
        },
      },
    ])
    useWorkflowStore().activeWorkflow = fromPartial({ path: 'text.json' })
    useExecutionStore().jobIdToSessionWorkflowPath.set('text-job', 'text.json')
    useAppModeStore().selectedOutputs = [toNodeId('1')]
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const history = scope.run(useOutputHistory)
    assert(history)

    await vi.waitFor(() =>
      expect(
        toValue(history.outputs.items).flatMap(history.allOutputs),
      ).toEqual([
        expect.objectContaining({
          nodeId: '1',
          mediaType: 'text',
          content: 'Recovered inline text',
        }),
      ]),
    )
  })

  it('does not start resolving abandoned history after switching to the asset API', async () => {
    let finishHistory!: (value: JobListItem[]) => void
    vi.mocked(api.getHistory).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishHistory = resolve
        }),
    )
    vi.mocked(api.fetchApi).mockImplementation(
      async () =>
        new Response(JSON.stringify({ assets: [], total: 0, has_more: false })),
    )
    const store = useAssetsStore()
    const pendingHistory = store.outputAssets.loadMore()
    Object.assign(useFeatureFlags().flags, { assetsEnabled: true })
    await nextTick()

    finishHistory([job('abandoned')])
    await pendingHistory
    await nextTick()

    expect(api.getJobDetail).not.toHaveBeenCalled()
    expect(toValue(store.flatOutputAssets.items)).toEqual([])
  })
})
