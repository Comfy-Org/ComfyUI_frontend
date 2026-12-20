import { effectScope, toValue } from 'vue'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import type { MediaAssetSortOption } from '@comfyorg/assets-core/media'
import { useServerSortedAssets } from '@/platform/assets/composables/useServerSortedAssets'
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
  const list = scope.run(() => useServerSortedAssets(tab, sortBy, true))!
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
