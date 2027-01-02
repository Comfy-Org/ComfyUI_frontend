import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { SerializedNodeId } from '@comfyorg/graph-model/nodeId'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { unflattenOutputAssets } from '@/platform/assets/adapters/outputAssetMappers'
import {
  resolveOutputAssetItems,
  resolveOutputAssetResolution,
} from '@/platform/assets/adapters/outputAssetResolver'
import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import type { OutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { buildAssetDeletionPlan } from '@/platform/assets/utils/assetDeletionPlan'
import { getTotalAssetOutputCount } from '@/platform/assets/utils/outputAssetCountUtil'
import { getOutputKey } from '@/platform/assets/utils/outputKeyUtil'

const mocks = vi.hoisted(() => ({
  getJobDetail: vi.fn(),
  getPreviewableOutputsFromJobDetail: vi.fn(),
  getJobAssets: vi.fn(),
  hasCompleteJobAssets: vi.fn(() => true),
  isCloud: false,
}))

vi.mock(import('@/platform/queue/services/jobOutputCache'), () => ({
  getJobDetail: mocks.getJobDetail,
  getPreviewableOutputsFromJobDetail: mocks.getPreviewableOutputsFromJobDetail,
  getJobAssets: mocks.getJobAssets,
  getJobAssetsResult: async (jobId: string) => ({
    assets: await mocks.getJobAssets(jobId),
    complete: mocks.hasCompleteJobAssets(),
  }),
}))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mocks.isCloud
  },
}))

type OutputOverrides = Partial<{
  filename: string
  subfolder: string
  nodeId: SerializedNodeId
  url: string
  display_name: string
  assetId: string
}>

function createOutput(overrides: OutputOverrides = {}): AugmentedResultItem {
  const merged: AugmentedResultItem = {
    filename: 'file.png',
    subfolder: 'sub',
    type: 'output',
    nodeId: '1',
    mediaType: 'images',
    url: 'https://example.com/file.png',
    ...overrides,
  }
  return {
    ...merged,
    previewUrl: merged.url,
    display_name: merged.display_name,
  }
}

function createAsset(
  overrides: Pick<AssetItem, 'id' | 'name'> & Partial<AssetItem>,
): AssetItem {
  return fromPartial({ tags: ['output'], ...overrides })
}

describe('getTotalAssetOutputCount', () => {
  it('counts a selected job once when its parent and expanded children overlap', () => {
    const parent = createAsset({
      id: 'job-1-parent',
      name: 'parent.png',
      user_metadata: {
        jobId: 'job-1',
        nodeId: '1',
        subfolder: 'outputs',
        outputCount: 4,
      },
    })
    const children = ['2', '3', '4'].map((nodeId) =>
      createAsset({
        id: `job-1-child-${nodeId}`,
        name: `child-${nodeId}.png`,
        user_metadata: {
          jobId: 'job-1',
          nodeId,
          subfolder: 'outputs',
        },
      }),
    )

    expect(getTotalAssetOutputCount([parent, ...children])).toBe(4)
  })

  it('counts distinct selected children from each job', () => {
    const assets = [
      createAsset({
        id: 'job-1-a',
        name: 'a.png',
        user_metadata: { jobId: 'job-1', nodeId: '1', subfolder: '' },
      }),
      createAsset({
        id: 'job-1-b',
        name: 'b.png',
        user_metadata: { jobId: 'job-1', nodeId: '2', subfolder: '' },
      }),
      createAsset({
        id: 'job-2-a',
        name: 'a.png',
        user_metadata: { jobId: 'job-2', nodeId: '1', subfolder: '' },
      }),
    ]

    expect(getTotalAssetOutputCount(assets)).toBe(3)
  })

  it('falls back to the grouped output count when output identities are incomplete', () => {
    const parent = createAsset({
      id: 'job-1-parent',
      name: 'parent.png',
      user_metadata: {
        jobId: 'job-1',
        nodeId: '1',
        subfolder: 'outputs',
        outputCount: 4,
      },
    })
    const child = createAsset({
      id: 'job-1-child',
      name: 'child.png',
      user_metadata: { jobId: 'job-1', nodeId: '2', subfolder: 'outputs' },
    })

    expect(getTotalAssetOutputCount([parent, child])).toBe(4)
  })

  it('distinguishes outputs whose path components share delimiters', () => {
    const assets = [
      createAsset({
        id: 'job-1-a',
        name: 'c.png',
        user_metadata: { jobId: 'job-1', nodeId: '1', subfolder: 'a-b' },
      }),
      createAsset({
        id: 'job-1-b',
        name: 'b-c.png',
        user_metadata: { jobId: 'job-1', nodeId: '1', subfolder: 'a' },
      }),
    ]

    expect(getTotalAssetOutputCount(assets)).toBe(2)
  })

  it('counts input assets once even when they carry output-shaped metadata', () => {
    const asset = createAsset({
      id: 'input-1',
      name: 'reference.png',
      tags: ['input'],
      user_metadata: {
        jobId: 'unrelated-job',
        nodeId: '1',
        subfolder: '',
        outputCount: 4,
      },
    })

    expect(getTotalAssetOutputCount([asset])).toBe(1)
  })
})

describe('resolveOutputAssetItems', () => {
  beforeEach(() => {
    mocks.isCloud = false
  })

  it('keeps the asset id an output already carries as the item id', async () => {
    const output = createOutput({
      filename: 'a.png',
      nodeId: '1',
      assetId: 'asset-a',
    })
    const metadata: OutputAssetMetadata = {
      jobId: 'job-1',
      nodeId: '1',
      subfolder: 'sub',
      outputCount: 1,
      allOutputs: [output],
    }

    const results = await resolveOutputAssetItems(metadata)

    expect(results).toHaveLength(1)
    expect(results[0].id).toBe('asset-a')
  })

  it('synthesizes an item id when the output carries an empty asset id', async () => {
    const output = createOutput({
      filename: 'a.png',
      nodeId: '1',
      assetId: '',
    })
    const metadata: OutputAssetMetadata = {
      jobId: 'job-1',
      nodeId: '1',
      subfolder: 'sub',
      outputCount: 1,
      allOutputs: [output],
    }

    const results = await resolveOutputAssetItems(metadata)

    expect(results[0].id).toBe(`job-1-${getOutputKey(output)}`)
  })

  it('maps outputs and excludes a composite output key', async () => {
    const outputA = createOutput({
      filename: 'a.png',
      nodeId: '1',
      url: 'https://example.com/a.png',
    })
    const outputB = createOutput({
      filename: 'b.png',
      nodeId: '2',
      url: 'https://example.com/b.png',
    })
    const metadata: OutputAssetMetadata = {
      jobId: 'job-1',
      nodeId: '1',
      subfolder: 'sub',
      executionTimeInSeconds: 12.5,
      outputCount: 2,
      allOutputs: [outputA, outputB],
    }

    const results = await resolveOutputAssetItems(metadata, {
      createdAt: '2025-01-01T00:00:00.000Z',
      excludeOutputKey: getOutputKey(outputB) ?? undefined,
    })

    expect(mocks.getJobDetail).not.toHaveBeenCalled()
    expect(results).toHaveLength(1)
    expect(results[0]).toEqual(
      expect.objectContaining({
        id: `job-1-${getOutputKey(outputA)}`,
        name: 'a.png',
        created_at: '2025-01-01T00:00:00.000Z',
        tags: ['output'],
        preview_url: 'https://example.com/a.png',
      }),
    )
    expect(results[0].user_metadata).toEqual(
      expect.objectContaining({
        jobId: 'job-1',
        nodeId: '1',
        subfolder: 'sub',
        executionTimeInSeconds: 12.5,
      }),
    )
  })

  it('loads full outputs when metadata indicates more outputs (newest first)', async () => {
    const previewOutput = createOutput({
      filename: 'preview.png',
      nodeId: '1',
      url: 'https://example.com/preview.png',
    })
    const fullOutput = createOutput({
      filename: 'full.png',
      nodeId: '2',
      url: 'https://example.com/full.png',
    })
    const metadata: OutputAssetMetadata = {
      jobId: 'job-2',
      nodeId: '1',
      subfolder: 'sub',
      outputCount: 3,
      allOutputs: [previewOutput],
    }
    const jobDetail = { id: 'job-1', outputs: {} }

    mocks.getJobDetail.mockResolvedValue(jobDetail)
    mocks.getPreviewableOutputsFromJobDetail.mockReturnValue([
      fullOutput,
      previewOutput,
    ])

    const results = await resolveOutputAssetItems(metadata)

    expect(mocks.getJobDetail).toHaveBeenCalledWith('job-2')
    expect(mocks.getPreviewableOutputsFromJobDetail).toHaveBeenCalledWith(
      jobDetail,
    )
    // Outputs are reversed so the most recent appears first
    expect(results.map((asset) => asset.name)).toEqual([
      'preview.png',
      'full.png',
    ])
  })

  it('uses the current preview for a successful empty detail response', async () => {
    const metadata: OutputAssetMetadata = {
      jobId: 'empty-detail',
      subfolder: 'sub',
      outputCount: 2,
      allOutputs: [createOutput({ filename: 'current.png' })],
    }
    const fallbackItems = [createAsset({ id: 'old', name: 'old.png' })]
    mocks.getJobDetail.mockResolvedValue({ id: 'empty-detail', outputs: {} })
    mocks.getPreviewableOutputsFromJobDetail.mockReturnValue([])
    const result = await resolveOutputAssetResolution(metadata, {
      fallbackItems,
    })
    expect(result.items.map(({ name }) => name)).toEqual(['current.png'])
    mocks.getJobDetail.mockResolvedValue(undefined)
    const unavailable = await resolveOutputAssetResolution(metadata, {
      fallbackItems,
    })
    expect(unavailable).toEqual({ items: fallbackItems, complete: false })
  })

  it('reverses outputs and excludes the correct key simultaneously', async () => {
    const outputA = createOutput({
      filename: 'a.png',
      nodeId: '1',
      url: 'https://example.com/a.png',
    })
    const outputB = createOutput({
      filename: 'b.png',
      nodeId: '2',
      url: 'https://example.com/b.png',
    })
    const outputC = createOutput({
      filename: 'c.png',
      nodeId: '3',
      url: 'https://example.com/c.png',
    })
    const metadata: OutputAssetMetadata = {
      jobId: 'job-combo',
      nodeId: '1',
      subfolder: 'sub',
      outputCount: 3,
      allOutputs: [outputA, outputB, outputC],
    }

    const results = await resolveOutputAssetItems(metadata, {
      excludeOutputKey: getOutputKey(outputB) ?? undefined,
    })

    expect(results.map((asset) => asset.name)).toEqual(['c.png', 'a.png'])
    expect(metadata.allOutputs).toEqual([outputA, outputB, outputC])
  })

  it('returns empty array when all outputs are excluded', async () => {
    const output = createOutput({
      filename: 'only.png',
      nodeId: '1',
      url: 'https://example.com/only.png',
    })
    const metadata: OutputAssetMetadata = {
      jobId: 'job-empty',
      nodeId: '1',
      subfolder: 'sub',
      outputCount: 1,
      allOutputs: [output],
    }

    const results = await resolveOutputAssetItems(metadata, {
      excludeOutputKey: getOutputKey(output) ?? undefined,
    })

    expect(results).toHaveLength(0)
  })

  it('propagates display_name from output to asset item', async () => {
    const output = createOutput({
      filename: 'abc123hash.png',
      nodeId: '1',
      url: 'https://example.com/abc123hash.png',
      display_name: 'ComfyUI_00001_.png',
    })
    const metadata: OutputAssetMetadata = {
      jobId: 'job-dn',
      nodeId: '1',
      subfolder: 'sub',
      outputCount: 1,
      allOutputs: [output],
    }

    const results = await resolveOutputAssetItems(metadata)

    expect(results).toHaveLength(1)
    expect(results[0].name).toBe('abc123hash.png')
    expect(results[0].display_name).toBe('ComfyUI_00001_.png')
  })

  it('omits display_name when not present in output', async () => {
    const output = createOutput({
      filename: 'file.png',
      nodeId: '1',
      url: 'https://example.com/file.png',
    })
    const metadata: OutputAssetMetadata = {
      jobId: 'job-nodn',
      nodeId: '1',
      subfolder: 'sub',
      outputCount: 1,
      allOutputs: [output],
    }

    const results = await resolveOutputAssetItems(metadata)

    expect(results).toHaveLength(1)
    expect(results[0].display_name).toBeUndefined()
  })

  /**
   * Two output records that share the composite
   * `<nodeId>-<subfolder>-<filename>` key produce colliding AssetItem ids,
   * which makes Vue's keyed v-for in VirtualGrid reuse one DOM node and
   * visibly duplicate the asset on scroll. A resolved job's asset list
   * must contain each composite key at most once.
   */
  it('deduplicates outputs that share the same composite output key', async () => {
    const first = createOutput({
      filename: 'ComfyUI_00001_.png',
      nodeId: '9',
      subfolder: '',
      url: 'https://example.com/first.png',
    })
    const duplicate = createOutput({
      filename: 'ComfyUI_00001_.png',
      nodeId: '9',
      subfolder: '',
      url: 'https://example.com/duplicate.png',
    })
    const distinct = createOutput({
      filename: 'ComfyUI_00002_.png',
      nodeId: '9',
      subfolder: '',
      url: 'https://example.com/distinct.png',
    })
    const metadata: OutputAssetMetadata = {
      jobId: 'job-dedupe',
      nodeId: '9',
      subfolder: '',
      outputCount: 3,
      allOutputs: [first, duplicate, distinct],
    }

    const results = await resolveOutputAssetItems(metadata)

    expect(results).toHaveLength(2)
    const ids = results.map((asset) => asset.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('collapses to a single asset when every output shares the same composite key', async () => {
    const shared = {
      filename: 'ComfyUI_00001_.png',
      nodeId: '9',
      subfolder: '',
    }
    const metadata: OutputAssetMetadata = {
      jobId: 'job-all-dup',
      nodeId: shared.nodeId,
      subfolder: shared.subfolder,
      outputCount: 3,
      allOutputs: [
        createOutput({ ...shared, url: 'https://example.com/a.png' }),
        createOutput({ ...shared, url: 'https://example.com/b.png' }),
        createOutput({ ...shared, url: 'https://example.com/c.png' }),
      ],
    }

    const results = await resolveOutputAssetItems(metadata)

    expect(results).toHaveLength(1)
  })

  it('keeps root outputs with empty subfolders', async () => {
    const output = createOutput({
      filename: 'root.png',
      nodeId: '1',
      subfolder: '',
      url: 'https://example.com/root.png',
    })
    const metadata: OutputAssetMetadata = {
      jobId: 'job-root',
      nodeId: '1',
      subfolder: '',
      outputCount: 1,
      allOutputs: [output],
    }

    const results = await resolveOutputAssetItems(metadata)

    expect(mocks.getJobDetail).not.toHaveBeenCalled()
    expect(results).toHaveLength(1)
    const [asset] = results

    expect(asset.id).toBe(`job-root-${getOutputKey(output)}`)
    assert.exists(asset.user_metadata, 'Expected output metadata')
    expect(asset.user_metadata.subfolder).toBe('')
  })

  describe('job asset enrichment (cloud)', () => {
    beforeEach(() => {
      mocks.isCloud = true
    })

    const singleOutputMetadata: OutputAssetMetadata = {
      jobId: 'job-cloud',
      nodeId: '1',
      subfolder: 'sub',
      outputCount: 1,
      allOutputs: [
        createOutput({
          filename: 'a.png',
          nodeId: '1',
          subfolder: 'sub',
          url: 'https://example.com/a.png',
        }),
      ],
    }
    const singleOutputId = `job-cloud-${getOutputKey({
      nodeId: '1',
      subfolder: 'sub',
      filename: 'a.png',
    })}`

    it('reports enrichment that has no complete asset list as partial', async () => {
      mocks.getJobAssets.mockResolvedValue([])
      mocks.hasCompleteJobAssets.mockReturnValueOnce(false)
      const result = await resolveOutputAssetResolution(singleOutputMetadata)
      expect(result.complete).toBe(false)
      expect(result.items.map(({ id }) => id)).toEqual([singleOutputId])
    })

    it.for([true, false])(
      'preserves completeness %s for nonempty Cloud results',
      async (complete) => {
        mocks.getJobAssets.mockResolvedValue([
          { id: 'asset-real', name: 'a.png' },
        ])
        mocks.hasCompleteJobAssets.mockReturnValueOnce(complete)
        const result = await resolveOutputAssetResolution(singleOutputMetadata)
        expect(result.complete).toBe(complete)
        expect(result.items[0].id).toBe('asset-real')
      },
    )

    it('overlays real asset id and preview matched by filename', async () => {
      mocks.getJobAssets.mockResolvedValue([
        {
          id: 'asset-real',
          name: 'a.png',
          hash: 'blake3:abc',
          preview_url: '/view/real.png',
          mime_type: 'image/png',
          size: 999,
          node_id: '7',
          output_key: 'images',
          output_index: 2,
          created_at: '2025-01-01T00:00:00.000Z',
        },
      ])

      const [asset] = await resolveOutputAssetItems(singleOutputMetadata)

      expect(mocks.getJobAssets).toHaveBeenCalledWith('job-cloud')
      expect(asset.id).toBe('asset-real')
      expect(asset.size).toBe(999)
      expect(asset.mime_type).toBe('image/png')
      expect(asset.preview_url).toBe('/view/real.png')
      expect(asset.user_metadata).not.toHaveProperty('outputKey')
      expect(asset.user_metadata).not.toHaveProperty('outputIndex')
    })

    it('keeps the output node context so it stays consistent with subfolder', async () => {
      mocks.getJobAssets.mockResolvedValue([
        {
          id: 'asset-real',
          name: 'a.png',
          node_id: '7',
          created_at: '2025-01-01T00:00:00.000Z',
        },
      ])

      const [asset] = await resolveOutputAssetItems(singleOutputMetadata)

      // useOutputStacks rebuilds getOutputKey(nodeId, subfolder, filename) from
      // this pair, so adopting the endpoint's disagreeing node_id would name an
      // output that does not exist.
      expect(asset.user_metadata).toEqual(
        expect.objectContaining({
          jobId: 'job-cloud',
          nodeId: '1',
          subfolder: 'sub',
        }),
      )
    })

    it('keeps synthesized fields when the matched asset omits them', async () => {
      mocks.getJobAssets.mockResolvedValue([
        {
          id: 'asset-real',
          name: 'a.png',
          node_id: null,
          preview_url: null,
          mime_type: null,
          size: null,
          created_at: null,
        },
      ])

      const [asset] = await resolveOutputAssetItems(singleOutputMetadata)

      expect(asset.id).toBe('asset-real')
      expect(asset.size).toBe(0)
      expect(asset.mime_type).toBeUndefined()
      expect(asset.preview_url).toBe('https://example.com/a.png')
      expect(asset.user_metadata).toEqual(
        expect.objectContaining({ nodeId: '1', subfolder: 'sub' }),
      )
    })

    it('does not adopt the endpoint hash as the storage filename', async () => {
      mocks.getJobAssets.mockResolvedValue([
        {
          id: 'asset-real',
          name: 'a.png',
          hash: 'blake3:abc',
          created_at: '2025-01-01T00:00:00.000Z',
        },
      ])

      const [asset] = await resolveOutputAssetItems(singleOutputMetadata)

      expect(asset.id).toBe('asset-real')
      expect(asset.hash).toBeUndefined()
    })

    it('prefers the synthesized resolution-capped thumbnail over the asset preview', async () => {
      mocks.getJobAssets.mockResolvedValue([
        {
          id: 'asset-real',
          name: 'a.png',
          preview_url: '/view/full-size.png',
          created_at: '2025-01-01T00:00:00.000Z',
        },
      ])

      const [asset] = await resolveOutputAssetItems(singleOutputMetadata)

      expect(asset.thumbnail_url).toBe('https://example.com/a.png')
      expect(asset.preview_url).toBe('/view/full-size.png')
    })

    it('leaves same-named outputs unresolved rather than guessing the pairing', async () => {
      const metadata: OutputAssetMetadata = {
        jobId: 'job-dup',
        nodeId: '1',
        subfolder: 'a',
        outputCount: 2,
        allOutputs: [
          createOutput({ filename: 'img.png', nodeId: '1', subfolder: 'a' }),
          createOutput({ filename: 'img.png', nodeId: '1', subfolder: 'b' }),
        ],
      }
      mocks.getJobAssets.mockResolvedValue([
        { id: 'asset-a', name: 'img.png', node_id: '1', created_at: 't' },
        { id: 'asset-b', name: 'img.png', node_id: '1', created_at: 't' },
      ])

      const results = await resolveOutputAssetItems(metadata)

      // Same filename and same node_id on both sides: nothing left to pair on,
      // so both keep their unique synthesized ids.
      expect(results.map((asset) => asset.id)).toEqual([
        `job-dup-${getOutputKey({
          nodeId: '1',
          subfolder: 'b',
          filename: 'img.png',
        })}`,
        `job-dup-${getOutputKey({
          nodeId: '1',
          subfolder: 'a',
          filename: 'img.png',
        })}`,
      ])
    })

    it('pairs same-named outputs by node id when the names collide', async () => {
      const metadata: OutputAssetMetadata = {
        jobId: 'job-dup',
        nodeId: '1',
        subfolder: 'a',
        outputCount: 2,
        allOutputs: [
          createOutput({ filename: 'img.png', nodeId: '1', subfolder: 'a' }),
          createOutput({ filename: 'img.png', nodeId: '2', subfolder: 'b' }),
        ],
      }
      mocks.getJobAssets.mockResolvedValue([
        { id: 'asset-node-1', name: 'img.png', node_id: '1', created_at: 't' },
        { id: 'asset-node-2', name: 'img.png', node_id: '2', created_at: 't' },
      ])

      const results = await resolveOutputAssetItems(metadata)

      expect(results.map((asset) => asset.id)).toEqual([
        'asset-node-2',
        'asset-node-1',
      ])
    })

    it('pairs a numeric output node id with the endpoint string node_id', async () => {
      const metadata: OutputAssetMetadata = {
        jobId: 'job-dup',
        nodeId: 1,
        subfolder: 'a',
        outputCount: 2,
        allOutputs: [
          createOutput({ filename: 'img.png', nodeId: 1, subfolder: 'a' }),
          createOutput({ filename: 'img.png', nodeId: 2, subfolder: 'b' }),
        ],
      }
      mocks.getJobAssets.mockResolvedValue([
        { id: 'asset-node-1', name: 'img.png', node_id: '1', created_at: 't' },
        { id: 'asset-node-2', name: 'img.png', node_id: '2', created_at: 't' },
      ])

      const results = await resolveOutputAssetItems(metadata)

      expect(results.map((asset) => asset.id)).toEqual([
        'asset-node-2',
        'asset-node-1',
      ])
    })

    it.for([
      {
        scenario: 'its temp twin is missing from the job assets',
        savedName: 'clip.gif',
        tempName: 'clip.gif',
        jobAssetIds: ['saved'],
      },
      {
        scenario: 'both twins are in the job assets',
        savedName: 'clip.gif',
        tempName: 'clip.gif',
        jobAssetIds: ['saved', 'temp'],
      },
      {
        scenario: 'the files differ by subfolder and one is missing',
        savedName: 'a/clip.gif',
        tempName: 'b/clip.gif',
        jobAssetIds: ['saved'],
      },
    ])(
      'deletes only the expanded file when $scenario',
      async ({ savedName, tempName, jobAssetIds }) => {
        const files = [
          createAsset({
            id: 'saved',
            name: savedName,
            job_id: 'job-twins',
            created_at: '2026-01-01T00:00:01.000Z',
          }),
          createAsset({
            id: 'temp',
            name: tempName,
            job_id: 'job-twins',
            created_at: '2026-01-01T00:00:02.000Z',
            tags: ['temp'],
          }),
        ]
        mocks.getJobAssets.mockResolvedValue(
          files
            .filter(({ id }) => jobAssetIds.includes(id))
            .map(({ id, name }) => ({ id, name })),
        )
        const [job] = unflattenOutputAssets(files)
        const metadata = getOutputAssetMetadata(job.user_metadata)
        assert(metadata)

        const [newest] = await resolveOutputAssetItems(metadata)

        expect(
          buildAssetDeletionPlan([newest], { assetsEnabled: true }),
        ).toMatchObject([{ kind: 'asset', id: 'temp' }])
      },
    )

    it('leaves an output unresolved when multiple assets share its filename', async () => {
      mocks.getJobAssets.mockResolvedValue([
        { id: 'asset-a', name: 'a.png', created_at: 't' },
        { id: 'asset-b', name: 'a.png', created_at: 't' },
      ])

      const [asset] = await resolveOutputAssetItems(singleOutputMetadata)

      expect(asset.id).toBe(singleOutputId)
    })

    it('resolves unambiguous names while skipping duplicated ones', async () => {
      const metadata: OutputAssetMetadata = {
        jobId: 'job-mixed',
        nodeId: '1',
        subfolder: 'a',
        outputCount: 3,
        allOutputs: [
          createOutput({ filename: 'img.png', nodeId: '1', subfolder: 'a' }),
          createOutput({ filename: 'img.png', nodeId: '1', subfolder: 'b' }),
          createOutput({ filename: 'unique.png', nodeId: '2', subfolder: 'a' }),
        ],
      }
      mocks.getJobAssets.mockResolvedValue([
        { id: 'asset-a', name: 'img.png', created_at: 't' },
        { id: 'asset-b', name: 'img.png', created_at: 't' },
        { id: 'asset-unique', name: 'unique.png', created_at: 't' },
      ])

      const results = await resolveOutputAssetItems(metadata)

      expect(results.map((asset) => asset.id)).toEqual([
        'asset-unique',
        `job-mixed-${getOutputKey({
          nodeId: '1',
          subfolder: 'b',
          filename: 'img.png',
        })}`,
        `job-mixed-${getOutputKey({
          nodeId: '1',
          subfolder: 'a',
          filename: 'img.png',
        })}`,
      ])
    })

    it('leaves unmatched outputs unresolved', async () => {
      mocks.getJobAssets.mockResolvedValue([
        { id: 'asset-real', name: 'other.png', created_at: 't' },
      ])

      const [asset] = await resolveOutputAssetItems(singleOutputMetadata)

      expect(asset.id).toBe(singleOutputId)
    })

    it('degrades to unresolved items when the endpoint returns nothing', async () => {
      mocks.getJobAssets.mockResolvedValue([])

      const [asset] = await resolveOutputAssetItems(singleOutputMetadata)

      expect(asset.id).toBe(singleOutputId)
    })

    it('does not call the endpoint on non-cloud distributions', async () => {
      mocks.isCloud = false

      await resolveOutputAssetItems(singleOutputMetadata)

      expect(mocks.getJobAssets).not.toHaveBeenCalled()
    })

    it('degrades gracefully when getJobAssets throws', async () => {
      mocks.getJobAssets.mockRejectedValue(new Error('Network error'))

      const [asset] = await resolveOutputAssetItems(singleOutputMetadata)

      expect(asset.id).toBe(singleOutputId)
    })

    it('does not call the endpoint when there are no outputs to enrich', async () => {
      const metadata: OutputAssetMetadata = {
        jobId: 'job-none',
        nodeId: '1',
        subfolder: 'sub',
        outputCount: 1,
        allOutputs: [],
      }

      const results = await resolveOutputAssetItems(metadata)

      expect(results).toHaveLength(0)
      expect(mocks.getJobAssets).not.toHaveBeenCalled()
    })

    it('hydrates full outputs before enrichment when metadata indicates more outputs', async () => {
      const previewOutput = createOutput({
        filename: 'preview.png',
        nodeId: '1',
        subfolder: 'sub',
        url: 'https://example.com/preview.png',
      })
      const fullOutput = createOutput({
        filename: 'full.png',
        nodeId: '2',
        subfolder: 'sub',
        url: 'https://example.com/full.png',
      })
      const metadata: OutputAssetMetadata = {
        jobId: 'job-cloud-full',
        nodeId: '1',
        subfolder: 'sub',
        outputCount: 2,
        allOutputs: [previewOutput],
      }

      mocks.getJobDetail.mockResolvedValue({
        id: 'job-cloud-full',
        outputs: {},
      })
      mocks.getPreviewableOutputsFromJobDetail.mockReturnValue([
        fullOutput,
        previewOutput,
      ])
      mocks.getJobAssets.mockResolvedValue([
        { id: 'asset-full', name: 'full.png', created_at: 't' },
        { id: 'asset-preview', name: 'preview.png', created_at: 't' },
      ])

      const results = await resolveOutputAssetItems(metadata)

      expect(mocks.getJobAssets).toHaveBeenCalledWith('job-cloud-full')
      expect(results.map((asset) => asset.id)).toEqual([
        'asset-preview',
        'asset-full',
      ])
    })
  })
})
