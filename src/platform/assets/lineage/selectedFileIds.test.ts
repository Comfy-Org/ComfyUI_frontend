import type { AssetItem } from '@comfyorg/assets-core/schema'
import { describe, expect, it, vi } from 'vitest'

import { resolveOutputAssetItems } from '@/platform/assets/adapters/outputAssetResolver'
import { resolveSelectedFileIds } from '@/platform/assets/lineage/selectedFileIds'

vi.mock(import('@/platform/assets/adapters/outputAssetResolver'))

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

function jobCard(
  outputCount: number,
  listedIds: (string | undefined)[],
  assetId?: string,
) {
  return file('job-1', {
    user_metadata: {
      jobId: 'job-1',
      subfolder: '',
      assetId,
      outputCount,
      allOutputs: listedIds.map((id) => ({ assetId: id, filename: 'a.png' })),
    },
  })
}

describe('resolveSelectedFileIds', () => {
  it('names every file a job card lists, without a lookup', async () => {
    const ids = await resolveSelectedFileIds([
      jobCard(3, [uuid(1), uuid(2), uuid(3)], uuid(3)),
      file(uuid(4)),
    ])

    expect(ids).toEqual([uuid(1), uuid(2), uuid(3), uuid(4)])
    expect(resolveOutputAssetItems).not.toHaveBeenCalled()
  })

  it('looks up the files of a job card that lists only some of them', async () => {
    vi.mocked(resolveOutputAssetItems).mockResolvedValue([
      file(uuid(1)),
      file(uuid(2)),
    ])

    expect(await resolveSelectedFileIds([jobCard(2, [uuid(1)])])).toEqual([
      uuid(1),
      uuid(2),
    ])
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
})
