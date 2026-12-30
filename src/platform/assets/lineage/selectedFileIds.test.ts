import type { JobOutputAsset } from '@comfyorg/api-client/jobs/jobTypes'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { describe, expect, it, vi } from 'vitest'

import { resolveSelectedFileIds } from '@/platform/assets/lineage/selectedFileIds'
import { api } from '@/scripts/api'

vi.mock(import('@/scripts/api'))

const uuid = (n: number) =>
  `7c1f1c52-3b0e-4c39-9b8e-${String(n).padStart(12, '0')}`

function file(id: string, fields: Partial<AssetItem> = {}): AssetItem {
  return {
    id,
    name: `${id}.png`,
    tags: ['output'],
    created_at: '2026-12-10T12:00:00Z',
    updated_at: '2026-12-10T12:00:00Z',
    ...fields,
  }
}

const JOB_ID = 'job-1'

function jobCard(outputCount: number, listedIds: string[] = []) {
  return file(JOB_ID, {
    user_metadata: {
      jobId: JOB_ID,
      subfolder: '',
      outputCount,
      allOutputs: listedIds.map((assetId) => ({ assetId, filename: 'a.png' })),
    },
  })
}

function jobAssetsAre(names: string[], complete = true) {
  const assets: JobOutputAsset[] = names.map((name, index) => ({
    id: uuid(index + 1),
    name,
  }))
  vi.mocked(api.getJobAssets).mockResolvedValue({ assets, complete })
}

describe('resolveSelectedFileIds', () => {
  it('names every file a job card lists, without a lookup', async () => {
    const ids = await resolveSelectedFileIds([
      jobCard(3, [uuid(1), uuid(2), uuid(3)]),
      file(uuid(4)),
    ])

    expect(ids).toEqual([uuid(1), uuid(2), uuid(3), uuid(4)])
    expect(api.getJobAssets).not.toHaveBeenCalled()
  })

  it.for([1, 2])(
    'names every Cloud asset of a job whose card lists too few of its %i outputs',
    async (count) => {
      const names = ['a.png', 'b.png'].slice(0, count)
      jobAssetsAre(names)

      expect(await resolveSelectedFileIds([jobCard(count)])).toEqual(
        names.map((_, index) => uuid(index + 1)),
      )
    },
  )

  it('finds a single output of a job by the name it shows', async () => {
    jobAssetsAre(['a.png', 'b.png'])
    const output = file(`${JOB_ID}-key`, {
      name: 'b1899186.png',
      display_name: 'b.png',
      user_metadata: { jobId: JOB_ID, subfolder: '' },
    })

    expect(await resolveSelectedFileIds([output])).toEqual([uuid(2)])
  })

  it('names a file once when its job card is selected too', async () => {
    expect(
      await resolveSelectedFileIds([
        jobCard(2, [uuid(1), uuid(2)]),
        file(uuid(2)),
      ]),
    ).toEqual([uuid(1), uuid(2)])
  })

  it('leaves out a file without a Cloud id', async () => {
    expect(
      await resolveSelectedFileIds([file('output-0-local.png'), file(uuid(1))]),
    ).toEqual([uuid(1)])
  })

  it('names nothing when a single output shares its name with another', async () => {
    jobAssetsAre(['a.png', 'a.png'])
    const output = file(`${JOB_ID}-key`, {
      name: 'a.png',
      user_metadata: { jobId: JOB_ID, subfolder: '' },
    })

    expect(await resolveSelectedFileIds([output])).toBeUndefined()
    expect(await resolveSelectedFileIds([jobCard(2)])).toEqual([
      uuid(1),
      uuid(2),
    ])
  })

  it('leaves out an output the job has no Cloud asset for', async () => {
    jobAssetsAre(['a.png'])

    expect(await resolveSelectedFileIds([jobCard(2)])).toEqual([uuid(1)])
  })

  it('names nothing when the files of one card could not all be read', async () => {
    jobAssetsAre(['a.png'], false)

    expect(
      await resolveSelectedFileIds([file(uuid(4)), jobCard(3, [uuid(1)])]),
    ).toBeUndefined()
  })
})
