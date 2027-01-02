import type { AssetItem, AssetResponse } from '@comfyorg/assets-core/schema'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, toValue } from 'vue'

import { unflattenOutputAssets } from '@/platform/assets/adapters/outputAssetMappers'
import {
  refreshAll,
  useAssetsQuery,
} from '@/platform/assets/composables/useAssetsQuery'
import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { loadRestOfJobs } from '@/platform/assets/utils/loadRestOfJobs'
import { api } from '@/scripts/api'
import { WrappedList } from '@/utils/pagedList'
import type { PagedList } from '@/utils/pagedList'

const distribution = vi.hoisted(() => ({ isCloud: false }))
vi.mock(import('@/platform/distribution/types'), () => distribution)
vi.mock(import('@/scripts/api'))

const fetchApi = vi.mocked(api.fetchApi)
const getJobAssets = vi.mocked(api.getJobAssets)

function file(id: string, jobId: string, second: number): AssetItem {
  const created_at = `2026-01-01T00:00:0${second}Z`
  return {
    id,
    name: `${id}.png`,
    job_id: jobId,
    tags: ['output'],
    created_at,
    updated_at: created_at,
  }
}

function page(assets: AssetItem[], nextCursor?: string): Response {
  return Response.json({
    assets,
    total: 3,
    has_more: nextCursor !== undefined,
    next_cursor: nextCursor,
  } satisfies AssetResponse)
}

const NEWER_JOB = '11111111-1111-4111-8111-111111111111'
const SPLIT_JOB = '22222222-2222-4222-8222-222222222222'

const newerJob = file('newer', NEWER_JOB, 3)
const loadedFile = file('second', SPLIT_JOB, 2)
const secondPage = () => page([file('first', SPLIT_JOB, 1)])

async function listSplitJob(
  firstPage = [newerJob, loadedFile],
  order: 'asc' | 'desc' = 'desc',
) {
  fetchApi.mockResolvedValueOnce(page(firstPage, 'page-2'))
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const list = scope.run(
    () =>
      new WrappedList(useAssetsQuery({ order }), (assets) =>
        unflattenOutputAssets(assets, order),
      ),
  )!
  await vi.waitFor(() => expect(toValue(list.items)).toHaveLength(2))
  const loadLastJob = () => loadRestOfJobs(list, [toValue(list.items).at(-1)!])
  return { list, loadLastJob }
}

function fileIds(jobs: AssetItem[] | undefined) {
  return jobs?.map(({ user_metadata }) =>
    getOutputAssetMetadata(user_metadata)?.allOutputs?.map(
      ({ assetId }) => assetId,
    ),
  )
}

function mockJobFiles(...files: AssetItem[]) {
  getJobAssets.mockResolvedValue({
    assets: files.map(({ id, name, created_at }) => ({ id, name, created_at })),
    complete: true,
  })
}

describe('loadRestOfJobs', () => {
  beforeEach(() => {
    distribution.isCloud = false
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
  })

  it.for([500, 400])(
    'keeps refusing a partly loaded job right after a page failed with %i',
    async (status) => {
      const { loadLastJob } = await listSplitJob()
      fetchApi.mockResolvedValueOnce(new Response(null, { status }))

      expect(await loadLastJob()).toBeUndefined()
      expect(await loadLastJob()).toBeUndefined()
    },
  )

  it('returns the whole job once a failed page loads', async () => {
    const { loadLastJob } = await listSplitJob()
    fetchApi.mockResolvedValueOnce(new Response(null, { status: 500 }))
    await loadLastJob()
    await vi.advanceTimersByTimeAsync(2000)
    fetchApi.mockResolvedValueOnce(secondPage())

    expect(fileIds(await loadLastJob())).toEqual([['first', 'second']])
  })

  it('loads the page again when another deletion interrupts it', async () => {
    const { list, loadLastJob } = await listSplitJob()
    fetchApi
      .mockImplementationOnce(
        (_, options) =>
          new Promise((_, reject) =>
            options?.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            ),
          ),
      )
      .mockResolvedValueOnce(secondPage())

    const loading = loadLastJob()
    await vi.waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(2))
    await list.invalidate([newerJob.id])

    expect(fileIds(await loading)).toEqual([['first', 'second']])
  })

  function interruptPages(list: PagedList<AssetItem>, times: number) {
    let interruptionsLeft = times
    fetchApi.mockImplementation((_, options) => {
      if (interruptionsLeft-- === 0) return Promise.resolve(secondPage())
      void list.invalidate([newerJob.id])
      return new Promise((_, reject) =>
        options?.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        ),
      )
    })
  }

  it('returns the whole job while a large deletion keeps interrupting it', async () => {
    const { list, loadLastJob } = await listSplitJob()
    interruptPages(list, 50)

    expect(fileIds(await loadLastJob())).toEqual([['first', 'second']])
  })

  it('gives up when the interruptions do not end', async () => {
    const { list, loadLastJob } = await listSplitJob()
    interruptPages(list, 5000)

    expect(await loadLastJob()).toBeUndefined()
  })

  it('gives up on a page whose body never arrives', async () => {
    const { loadLastJob } = await listSplitJob()
    fetchApi.mockResolvedValueOnce(new Response(new ReadableStream()))
    const settled = vi.fn()

    void loadLastJob().then(settled)
    await vi.advanceTimersByTimeAsync(60_000)

    expect(settled).toHaveBeenCalledExactlyOnceWith(undefined)
  })

  it('finds the whole job again when the list was reset', async () => {
    const { list } = await listSplitJob()
    const staleJob = toValue(list.items).at(-1)!
    fetchApi
      .mockResolvedValueOnce(page([newerJob], 'page-2'))
      .mockResolvedValueOnce(page([loadedFile, file('first', SPLIT_JOB, 1)]))
    await list.invalidate()

    expect(fileIds(await loadRestOfJobs(list, [staleJob]))).toEqual([
      ['first', 'second'],
    ])
  })

  it('refuses a job that is no longer listed', async () => {
    const { list } = await listSplitJob()
    const staleJob = toValue(list.items).at(-1)!
    fetchApi.mockResolvedValueOnce(page([newerJob]))
    await list.invalidate()

    expect(await loadRestOfJobs(list, [staleJob])).toBeUndefined()
  })

  it('gives up on a server that never stops sending pages', async () => {
    const { loadLastJob } = await listSplitJob()
    let pageNumber = 2
    fetchApi.mockImplementation(async () =>
      page([loadedFile], `page-${++pageNumber}`),
    )

    expect(await loadLastJob()).toBeUndefined()
  })

  it.for([undefined, 'page-2'])(
    'refuses when the server has more but its next cursor is %s',
    async (nextCursor) => {
      const { loadLastJob } = await listSplitJob()
      const stuckPage = Response.json({
        assets: [file('first', SPLIT_JOB, 1)],
        total: 3,
        has_more: true,
        next_cursor: nextCursor,
      } satisfies AssetResponse)
      fetchApi.mockResolvedValueOnce(stuckPage)

      expect(await loadLastJob()).toBeUndefined()
    },
  )

  it('refuses after a refresh that could not reach the end', async () => {
    const { loadLastJob } = await listSplitJob()
    fetchApi.mockResolvedValueOnce(
      Response.json({
        assets: [newerJob, loadedFile],
        total: 3,
        has_more: true,
      } satisfies AssetResponse),
    )
    await refreshAll()

    expect(await loadLastJob()).toBeUndefined()
  })

  it('returns the whole job when a refresh reaches the end first', async () => {
    const { loadLastJob } = await listSplitJob()
    let finishRefresh = (_: Response) => {}
    fetchApi.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRefresh = resolve
        }),
    )
    const refreshing = refreshAll()
    await vi.waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(2))

    const loading = loadLastJob()
    finishRefresh(page([newerJob, loadedFile, file('first', SPLIT_JOB, 1)]))
    await refreshing

    expect(fileIds(await loading)).toEqual([['first', 'second']])
  })

  describe('on Cloud, where jobs run at the same time', () => {
    beforeEach(() => {
      distribution.isCloud = true
    })

    it.for([
      { order: 'desc', seconds: [5, 3, 1, 0] },
      { order: 'asc', seconds: [0, 2, 4, 5] },
    ] as const)(
      'returns the whole job when another is listed after it, $order',
      async ({ order, seconds }) => {
        const [start, other, middle, rest] = seconds
        const firstPage = [
          file('start', SPLIT_JOB, start),
          file('other', NEWER_JOB, other),
          file('middle', SPLIT_JOB, middle),
        ]
        const restFile = file('rest', SPLIT_JOB, rest)
        mockJobFiles(firstPage[0], firstPage[2], restFile)
        const { list } = await listSplitJob(firstPage, order)
        fetchApi.mockResolvedValueOnce(page([restFile]))

        const loaded = await loadRestOfJobs(
          list,
          [toValue(list.items)[0]],
          order,
        )

        expect(fileIds(loaded)?.[0]).toHaveLength(3)
      },
    )

    it('loads no page once the list has passed the job', async () => {
      mockJobFiles(newerJob)
      const { list } = await listSplitJob()

      await loadRestOfJobs(list, [toValue(list.items)[0]])

      expect(fetchApi).toHaveBeenCalledOnce()
    })

    it('refuses when the server cannot list the files of a job', async () => {
      getJobAssets.mockResolvedValue({ assets: [], complete: false })
      const { loadLastJob } = await listSplitJob()
      fetchApi.mockResolvedValueOnce(secondPage())

      expect(await loadLastJob()).toBeUndefined()
    })

    it('gives up when listing the files of a job never finishes', async () => {
      getJobAssets.mockReturnValue(new Promise(() => {}))
      const { loadLastJob } = await listSplitJob()
      fetchApi.mockResolvedValueOnce(secondPage())
      const settled = vi.fn()

      void loadLastJob().then(settled)
      await vi.advanceTimersByTimeAsync(60_000)

      expect(settled).toHaveBeenCalledExactlyOnceWith(undefined)
    })
  })
})
