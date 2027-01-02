import type { MediaAssetSortOption } from '@comfyorg/assets-core/media'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, nextTick, ref, toValue } from 'vue'

import { resolveOutputAssetItems } from '@/platform/assets/adapters/outputAssetResolver'
import { useServerSortedAssets } from '@/platform/assets/composables/useServerSortedAssets'
import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { buildAssetDeletionPlan } from '@/platform/assets/utils/assetDeletionPlan'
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
  const list = scope.run(() => useServerSortedAssets(tab, sortBy, '', true))!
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
    'searches names on the server when sorted by $sortBy',
    ({ sortBy, sort, order }) => {
      const scope = effectScope()
      onTestFinished(() => scope.stop())
      scope.run(() => useServerSortedAssets('output', sortBy, 'cat 1', true))

      const [url] = fetchApiMock.mock.calls[0]
      const { searchParams } = new URL(url, 'http://localhost')
      expect(Object.fromEntries(searchParams)).toMatchObject({
        name_contains: 'cat 1',
        sort,
        order,
        tags_any: 'output,temp',
      })
    },
  )

  it('sends no name filter without a search', async () => {
    await listSorted('input', 'az')

    const [url] = fetchApiMock.mock.calls[0]
    const { searchParams } = new URL(url, 'http://localhost')
    expect(searchParams.has('name_contains')).toBe(false)
  })

  it('leaves newest first to the store until there is a search, and again once it is cleared', async () => {
    const search = ref('')
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    const list = scope.run(() =>
      useServerSortedAssets('output', 'newest', search, true),
    )!
    expect(list.value).toBeUndefined()

    search.value = 'cat'
    await nextTick()
    expect(list.value).toBeDefined()

    search.value = ''
    await nextTick()
    expect(list.value).toBeUndefined()
  })

  it('makes a job card of the matching files only', async () => {
    const scope = effectScope()
    onTestFinished(() => scope.stop())
    fetchApiMock.mockImplementation(async () =>
      Response.json({
        assets: [
          outputFile('cat-2', JOB_1, '2026-01-02T00:00:00Z'),
          outputFile('cat-1', JOB_1, '2026-01-01T00:00:00Z'),
        ],
        total: 2,
        has_more: false,
      }),
    )
    const list = scope.run(() =>
      useServerSortedAssets('output', 'newest', 'cat', true),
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
  })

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
})
