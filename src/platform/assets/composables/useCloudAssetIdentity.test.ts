import type { JobOutputAsset } from '@comfyorg/api-client/jobs/jobTypes'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, shallowRef } from 'vue'

import {
  mapInputFileToAssetItem,
  mapOutputFileToAssetItem,
  mapTaskOutputToAssetItem,
  unflattenOutputAssets,
} from '@/platform/assets/adapters/outputAssetMappers'
import { resolveOutputAssetItems } from '@/platform/assets/adapters/outputAssetResolver'
import {
  resolveCloudAssetIdentity,
  useCloudAssetIdentity,
} from '@/platform/assets/composables/useCloudAssetIdentity'
import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import {
  getJobAssets,
  getJobDetail,
} from '@/platform/queue/services/jobOutputCache'

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: true,
  isDesktop: false,
  isNightly: false,
}))
vi.mock(import('@/platform/queue/services/jobOutputCache'), () => ({
  getJobAssets: vi.fn(),
  getJobDetail: vi.fn(),
  getPreviewableOutputsFromJobDetail: vi.fn(() => []),
}))

const JOB_ID = '11111111-1111-4111-8111-111111111111'
const FIRST_ID = '22222222-2222-4222-8222-222222222222'
const LAST_ID = '33333333-3333-4333-8333-333333333333'
const DIGEST = 'cd'.repeat(32)
const HASH = `blake3:${DIGEST}`
const STORED_HASH = `${DIGEST}.png`

function apiAsset(fields: Partial<AssetItem> = {}): AssetItem {
  return {
    id: FIRST_ID,
    name: 'a.png',
    hash: HASH,
    tags: ['output'],
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...fields,
  }
}

function output(fields: Partial<AugmentedResultItem> = {}) {
  return fromPartial<AugmentedResultItem>({
    filename: 'a.png',
    nodeId: '9',
    subfolder: '',
    type: 'output',
    mediaType: 'images',
    ...fields,
  })
}

function historyItem(outputs: AugmentedResultItem[]): AssetItem {
  const item = mapTaskOutputToAssetItem(
    {
      jobId: JOB_ID,
      createTime: 0,
      executionStartTimestamp: undefined,
      executionTimeInSeconds: undefined,
    },
    outputs[0],
  )
  return {
    ...item,
    user_metadata: {
      ...item.user_metadata,
      outputCount: outputs.length,
      allOutputs: outputs,
    },
  }
}

function serveJobAssets(assets: Partial<JobOutputAsset>[]) {
  vi.mocked(getJobAssets).mockResolvedValue(
    assets.map((asset) => fromPartial<JobOutputAsset>(asset)),
  )
}

beforeEach(() => serveJobAssets([]))

describe('resolveCloudAssetIdentity', () => {
  it.for([
    { name: 'an upload', asset: apiAsset({ tags: ['input'] }), id: FIRST_ID },
    {
      name: 'one file of a job',
      asset: mapOutputFileToAssetItem(apiAsset({ job_id: JOB_ID })),
      id: FIRST_ID,
    },
    {
      name: 'the representative file of a grouped tile',
      asset: unflattenOutputAssets([
        apiAsset({ job_id: JOB_ID, hash: `${'ab'.repeat(32)}.png` }),
        apiAsset({
          id: LAST_ID,
          name: 'b.png',
          job_id: JOB_ID,
          created_at: '2026-01-01T00:00:01Z',
        }),
      ])[0],
      id: LAST_ID,
    },
  ])('reads $name from the item', async ({ asset, id }) => {
    expect(await resolveCloudAssetIdentity(asset)).toEqual({ id, hash: HASH })
    expect(getJobAssets).not.toHaveBeenCalled()
  })

  it.for([
    { name: 'a canonical hash', stored: HASH, hash: HASH },
    { name: 'a storage key', stored: STORED_HASH, hash: HASH },
    { name: 'a bare digest', stored: DIGEST, hash: HASH },
    { name: 'no hash from a file name', stored: 'photo.png', hash: undefined },
  ])('reads $name', async ({ stored, hash }) => {
    expect(await resolveCloudAssetIdentity(apiAsset({ hash: stored }))).toEqual(
      { id: FIRST_ID, hash },
    )
  })

  it('finds the asset of a job history tile among the assets of its job', async () => {
    serveJobAssets([
      { id: FIRST_ID, name: 'a.png', hash: STORED_HASH },
      { id: LAST_ID, name: 'b.png' },
    ])

    expect(
      await resolveCloudAssetIdentity(
        historyItem([output(), output({ filename: 'b.png' })]),
      ),
    ).toEqual({ id: FIRST_ID, hash: HASH })
  })

  it('takes the hash of an expanded job output from the assets of its job', async () => {
    serveJobAssets([{ id: FIRST_ID, name: 'a.png', hash: STORED_HASH }])
    const metadata = getOutputAssetMetadata(
      historyItem([output()]).user_metadata,
    )!
    const [expanded] = await resolveOutputAssetItems(metadata)

    expect(await resolveCloudAssetIdentity(expanded)).toEqual({
      id: FIRST_ID,
      hash: HASH,
    })
  })

  it('keeps the hash a grouped tile gave its expanded output when the job assets fail', async () => {
    vi.mocked(getJobAssets).mockRejectedValue(new Error('offline'))
    const [tile] = unflattenOutputAssets([
      apiAsset({ job_id: JOB_ID, hash: STORED_HASH }),
      apiAsset({ id: LAST_ID, name: 'b.png', job_id: JOB_ID }),
    ])
    const expanded = await resolveOutputAssetItems(
      getOutputAssetMetadata(tile.user_metadata)!,
    )

    expect(
      await resolveCloudAssetIdentity(
        expanded.find(({ name }) => name === 'a.png')!,
      ),
    ).toEqual({ id: FIRST_ID, hash: HASH })
  })

  it('keeps the listed id and hash of an expanded output when the job assets offer another file of that name', async () => {
    serveJobAssets([{ id: LAST_ID, name: 'a.png', hash: 'ab'.repeat(32) }])
    const [expanded] = await resolveOutputAssetItems({
      jobId: JOB_ID,
      nodeId: '9',
      subfolder: '',
      allOutputs: [output({ assetId: FIRST_ID, hash: STORED_HASH })],
    })

    expect(await resolveCloudAssetIdentity(expanded)).toEqual({
      id: FIRST_ID,
      hash: HASH,
    })
  })

  it('has no identity when the other outputs of the job cannot be loaded', async () => {
    vi.mocked(getJobDetail).mockResolvedValue(undefined)
    serveJobAssets([{ id: LAST_ID, name: 'a.png', node_id: '10' }])
    const tile = historyItem([output()])
    tile.user_metadata = { ...tile.user_metadata, outputCount: 2 }

    expect(await resolveCloudAssetIdentity(tile)).toBeUndefined()
  })

  it.for([
    { name: 'a job without assets', assets: [], outputs: [output()] },
    {
      name: 'a name two nodes wrote and only one asset has',
      assets: [{ id: LAST_ID, name: 'a.png' }],
      outputs: [output(), output({ nodeId: '10' })],
    },
  ])('has no identity for $name', async ({ assets, outputs }) => {
    serveJobAssets(assets)

    expect(
      await resolveCloudAssetIdentity(historyItem(outputs)),
    ).toBeUndefined()
  })

  it('has no identity for the client-made id of an unmatched job output', async () => {
    const metadata = getOutputAssetMetadata(
      historyItem([output()]).user_metadata,
    )!
    const [placeholder] = await resolveOutputAssetItems(metadata)

    expect(placeholder.id).toContain(JOB_ID)
    expect(await resolveCloudAssetIdentity(placeholder)).toBeUndefined()
  })

  it('has no identity for a file listed from the input folder', async () => {
    expect(
      await resolveCloudAssetIdentity(mapInputFileToAssetItem('a.png', 0)),
    ).toBeUndefined()
  })

  it('keeps the id when the hash cannot be loaded', async () => {
    vi.mocked(getJobAssets).mockRejectedValue(new Error('offline'))
    const asset = mapOutputFileToAssetItem(
      apiAsset({ job_id: JOB_ID, hash: undefined }),
    )

    expect(await resolveCloudAssetIdentity(asset)).toEqual({
      id: FIRST_ID,
      hash: undefined,
    })
  })
})

describe('useCloudAssetIdentity', () => {
  it('ignores a lookup that finishes after another asset opened', async () => {
    let finish: (assets: JobOutputAsset[]) => void = () => {}
    vi.mocked(getJobAssets).mockReturnValue(
      new Promise((resolve) => (finish = resolve)),
    )
    const asset = shallowRef<AssetItem | undefined>(historyItem([output()]))
    const scope = effectScope()
    const identity = scope.run(() => useCloudAssetIdentity(asset))!
    expect(identity.value).toBeUndefined()

    asset.value = apiAsset({ id: LAST_ID })
    await nextTick()
    finish([fromPartial({ id: FIRST_ID, name: 'a.png', hash: STORED_HASH })])
    await new Promise((resolve) => setTimeout(resolve))

    expect(identity.value).toEqual({ id: LAST_ID, hash: HASH })
    scope.stop()
  })

  it('looks nothing up without an asset', () => {
    const scope = effectScope()
    const identity = scope.run(() => useCloudAssetIdentity(undefined))!

    expect(identity.value).toBeUndefined()
    expect(getJobAssets).not.toHaveBeenCalled()
    scope.stop()
  })
})
