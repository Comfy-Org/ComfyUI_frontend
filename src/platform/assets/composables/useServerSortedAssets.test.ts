import type {
  MediaAssetDateFilter,
  MediaAssetSortOption,
} from '@comfyorg/assets-core/media'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, nextTick, ref, toValue } from 'vue'

import { resolveOutputAssetItems } from '@/platform/assets/adapters/outputAssetResolver'
import { useServerSortedAssets } from '@/platform/assets/composables/useServerSortedAssets'
import type { MediaTypeFilter } from '@/platform/assets/mediaAssetFilterOptions'
import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { buildAssetDeletionPlan } from '@/platform/assets/utils/assetDeletionPlan'
import { buildAssetExportRequest } from '@/platform/assets/utils/assetExportPlan'
import { api } from '@/scripts/api'

vi.mock(import('@/scripts/api'))

const fetchApiMock = vi.mocked(api.fetchApi)

const JOB_1 = '11111111-1111-4111-8111-111111111111'
const JOB_2 = '22222222-2222-4222-8222-222222222222'

function outputFile(id: string, job_id: string, created_at: string) {
  return {
    id,
    name: `${id}.png`,
    job_id,
    tags: ['output'],
    created_at,
    updated_at: created_at,
  }
}

beforeEach(() => {
  fetchApiMock.mockImplementation(async () =>
    Response.json({
      assets: [
        outputFile('a', JOB_1, '2026-01-01T00:00:00Z'),
        outputFile('b', JOB_2, '2026-01-03T00:00:00Z'),
        outputFile('c', JOB_1, '2026-01-02T00:00:00Z'),
      ],
      total: 3,
      has_more: false,
    }),
  )
})

async function listSorted(
  tab: 'input' | 'output',
  sortBy: MediaAssetSortOption,
) {
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  const list = scope.run(() =>
    useServerSortedAssets({ tab, sortBy, enabled: true }),
  )!
  return vi.waitUntil(() => {
    const items = toValue(list.value?.items)
    return items?.length ? items : undefined
  })
}

describe('useServerSortedAssets', () => {
  it.for([
    { sortBy: 'oldest', sort: 'created_at', order: 'asc' },
    { sortBy: 'az', sort: 'name', order: 'asc' },
    { sortBy: 'za', sort: 'name', order: 'desc' },
  ] as const)(
    'asks the server for $sort $order when sorted by $sortBy',
    async ({ sortBy, sort, order }) => {
      await listSorted('input', sortBy)

      const [url] = fetchApiMock.mock.calls[0]
      const { searchParams } = new URL(url, 'http://localhost')
      expect(Object.fromEntries(searchParams)).toMatchObject({
        sort,
        order,
        tags_any: 'input',
      })
    },
  )

  it.for([
    { sortBy: 'newest', sort: 'created_at', order: 'desc' },
    { sortBy: 'longest', sort: 'created_at', order: 'desc' },
    { sortBy: 'oldest', sort: 'created_at', order: 'asc' },
    { sortBy: 'az', sort: 'name', order: 'asc' },
    { sortBy: 'za', sort: 'name', order: 'desc' },
  ] as const)(
    'searches and filters on the server when sorted by $sortBy',
    ({ sortBy, sort, order }) => {
      vi.setSystemTime(new Date('2026-07-27T12:00:00Z'))
      const scope = effectScope()
      onTestFinished(() => scope.stop())
      scope.run(() =>
        useServerSortedAssets({
          tab: 'output',
          sortBy,
          search: 'cat 1',
          mediaTypes: ['video', '3d'],
          dateFilter: 'week',
          enabled: true,
        }),
      )

      const [url] = fetchApiMock.mock.calls[0]
      const { searchParams } = new URL(url, 'http://localhost')
      expect(Object.fromEntries(searchParams)).toMatchObject({
        name_contains: 'cat 1',
        media_type: '3d,video',
        created_after: '2026-07-20T12:00:00.000Z',
        sort,
        order,
        tags_any: 'output,temp',
      })
    },
  )

  it('sends no search or filter when there is none', async () => {
    await listSorted('input', 'az')

    const [url] = fetchApiMock.mock.calls[0]
    const { searchParams } = new URL(url, 'http://localhost')
    expect(searchParams.has('name_contains')).toBe(false)
    expect(searchParams.has('media_type')).toBe(false)
    expect(searchParams.has('created_after')).toBe(false)
  })

  it('leaves newest first to the store until there is a search or filter, and again once it is cleared', async () => {
    const search = ref('')
    const mediaTypes = ref<MediaTypeFilter[]>([])
    const dateFilter = ref<MediaAssetDateFilter>('')
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const list = scope.run(() =>
      useServerSortedAssets({
        tab: 'output',
        sortBy: 'newest',
        search,
        mediaTypes,
        dateFilter,
        enabled: true,
      }),
    )!
    const isListedByServer = async () => {
      await nextTick()
      return list.value !== undefined
    }
    expect(await isListedByServer()).toBe(false)

    search.value = 'cat'
    expect(await isListedByServer()).toBe(true)
    search.value = ''
    expect(await isListedByServer()).toBe(false)

    mediaTypes.value = ['video']
    expect(await isListedByServer()).toBe(true)
    mediaTypes.value = []
    expect(await isListedByServer()).toBe(false)

    dateFilter.value = 'today'
    expect(await isListedByServer()).toBe(true)
    dateFilter.value = ''
    expect(await isListedByServer()).toBe(false)
  })

  it('pages through the matching assets with the same filters', async () => {
    fetchApiMock
      .mockResolvedValueOnce(
        Response.json({
          assets: [outputFile('first', JOB_1, '2026-01-02T00:00:00Z')],
          total: 2,
          has_more: true,
          next_cursor: 'page-2',
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          assets: [outputFile('second', JOB_2, '2026-01-01T00:00:00Z')],
          total: 2,
          has_more: false,
        }),
      )
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const list = scope.run(() =>
      useServerSortedAssets({
        tab: 'output',
        sortBy: 'newest',
        mediaTypes: ['image'],
        dateFilter: 'month',
        enabled: true,
      }),
    )!
    await vi.waitUntil(() => toValue(list.value?.items)?.length === 1)

    await list.value!.loadMore()

    expect(toValue(list.value!.items)).toHaveLength(2)
    const [first, second] = fetchApiMock.mock.calls.map(
      ([url]) => new URL(url, 'http://localhost').searchParams,
    )
    expect(second.get('after')).toBe('page-2')
    expect(second.get('media_type')).toBe('image')
    expect(second.get('created_after')).toBe(first.get('created_after'))
  })

  it.for([
    { by: 'search', query: { search: 'cat' } },
    { by: 'type filter', query: { mediaTypes: ['image' as const] } },
  ])(
    'makes a job card of the files that match the $by only',
    async ({ query }) => {
      fetchApiMock.mockImplementation(async (url) => {
        const { searchParams } = new URL(url, 'http://localhost')
        const assets = [
          outputFile('cat-2', JOB_1, '2026-01-02T00:00:00Z'),
          outputFile('cat-1', JOB_1, '2026-01-01T00:00:00Z'),
          {
            ...outputFile('dog', JOB_1, '2026-01-01T00:00:00Z'),
            name: 'dog.mp4',
          },
        ].filter(
          ({ name }) =>
            name.includes(searchParams.get('name_contains') ?? '') &&
            (searchParams.get('media_type') !== 'image' ||
              name.endsWith('.png')),
        )
        return Response.json({ assets, total: assets.length, has_more: false })
      })
      const scope = effectScope()
      onTestFinished(() => scope.stop())
      const list = scope.run(() =>
        useServerSortedAssets({
          tab: 'output',
          sortBy: 'newest',
          ...query,
          enabled: true,
        }),
      )!
      const [card] = await vi.waitUntil(() => {
        const items = toValue(list.value?.items)
        return items?.length ? items : undefined
      })

      const metadata = getOutputAssetMetadata(card.user_metadata)!
      expect(metadata.outputCount).toBe(2)
      const opened = await resolveOutputAssetItems(metadata)
      expect(opened.map(({ id }) => id)).toEqual(['cat-2', 'cat-1'])
      const deleted = buildAssetDeletionPlan([card], { assetsEnabled: true })
      expect(deleted.map(({ kind, id }) => [kind, id])).toEqual([
        ['asset', 'cat-1'],
        ['asset', 'cat-2'],
      ])
      expect(buildAssetExportRequest([card])).toMatchObject({
        job_ids: [JOB_1],
        job_asset_name_filters: { [JOB_1]: ['cat-1.png', 'cat-2.png'] },
      })
    },
  )

  it('lists every file of a job at its own name', async () => {
    const assets = await listSorted('output', 'az')

    expect(
      assets.map(({ id, user_metadata }) => [id, user_metadata?.jobId]),
    ).toEqual([
      ['a', JOB_1],
      ['b', JOB_2],
      ['c', JOB_1],
    ])
  })

  it('links a file to its own job as a single card whatever its stored metadata says', async () => {
    fetchApiMock.mockImplementation(async () =>
      Response.json({
        assets: [
          {
            ...outputFile('a', JOB_1, '2026-01-01T00:00:00Z'),
            user_metadata: {
              jobId: JOB_2,
              assetId: 'other',
              outputCount: 3,
              allOutputs: [],
            },
          },
        ],
        total: 1,
        has_more: false,
      }),
    )

    const [file] = await listSorted('output', 'az')

    expect(file.user_metadata).toEqual({
      jobId: JOB_1,
      subfolder: '',
      assetId: 'a',
    })
  })

  it('groups the files of a job into one card when sorted by date', async () => {
    const assets = await listSorted('output', 'oldest')

    expect(assets.map(({ id }) => id)).toEqual([JOB_1, JOB_2])
  })

  it('downloads the whole job of a card when nothing narrows the list', async () => {
    const assets = await listSorted('output', 'oldest')

    const request = buildAssetExportRequest([...assets])

    expect(request.job_ids).toEqual([JOB_1, JOB_2])
    expect(request.job_asset_name_filters).toBeUndefined()
  })
})
