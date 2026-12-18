import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { api } from '@/scripts/api'

import {
  getStoredAssetRoot,
  mapInputFileToAssetItem,
  unflattenOutputAssets
} from '@/platform/assets/adapters/outputAssetMappers'
import { resolveOutputAssetItems } from '@/platform/assets/adapters/outputAssetResolver'

vi.mock(import('@/scripts/api'))

beforeEach(() => {
  vi.mocked(api.apiURL).mockImplementation((path) => `/api${path}`)
  vi.mocked(api.getServerFeature).mockReturnValue(false)
})

vi.mock(import('@/platform/distribution/cloudPreviewUtil'), () => ({
  appendCloudResParam: vi.fn()
}))

describe('mapInputFileToAssetItem', () => {
  it('preserves a clean filename', () => {
    const asset = mapInputFileToAssetItem('photo.png', 0, 'input')

    expect(asset.name).toBe('photo.png')
    expect(asset.id).toBe('input-0-photo.png')
    expect(asset.preview_url).toBe('/api/view?filename=photo.png&type=input')
  })

  it.for([
    ['photo.png [input]', 'photo.png'],
    ['photo.png [output]', 'photo.png'],
    ['photo.png [temp]', 'photo.png'],
    ['clip.mp4[input]', 'clip.mp4'],
    ['MyFile.WEBP [Input]', 'MyFile.WEBP']
  ])(
    'strips ComfyUI directory annotation: %s -> %s',
    ([input, expectedName]) => {
      const asset = mapInputFileToAssetItem(input, 1, 'input')

      expect(asset.name).toBe(expectedName)
      expect(asset.id).toBe(`input-1-${expectedName}`)
      expect(asset.preview_url).toBe(
        `/api/view?filename=${encodeURIComponent(expectedName)}&type=input`
      )
    }
  )

  it('leaves non-annotation brackets in the filename intact', () => {
    const asset = mapInputFileToAssetItem('my [draft] image.png', 0, 'input')

    expect(asset.name).toBe('my [draft] image.png')
  })

  it('previews a nested file using its directory and basename separately', () => {
    const asset = mapInputFileToAssetItem(
      'references\\drafts\\photo.png [input]',
      0
    )

    expect(asset.preview_url).toBe(
      '/api/view?filename=photo.png&type=input&subfolder=references%2Fdrafts'
    )
  })

  it('uses the directory passed in for the type query param', () => {
    const asset = mapInputFileToAssetItem('clip.mp4 [output]', 0, 'output')

    expect(asset.preview_url).toBe('/api/view?filename=clip.mp4&type=output')
    expect(asset.tags).toEqual(['output'])
  })
})

describe('unflattenOutputAssets', () => {
  it.for(['asc', 'desc'] as const)(
    'keeps the listed order of assets created at the same time (%s)',
    (order) => {
      const created_at = '2026-01-01T00:00:00Z'
      const assets = ['a', 'b', 'c'].map((id) => ({
        id,
        name: `${id}.png`,
        size: 1,
        tags: ['output'],
        created_at,
        updated_at: created_at
      }))

      expect(unflattenOutputAssets(assets, order).map(({ id }) => id)).toEqual([
        'a',
        'b',
        'c'
      ])
    }
  )

  it('places a job by its first file when listed oldest first', () => {
    const file = (id: string, job_id: string, created_at: string) => ({
      id,
      name: `${id}.png`,
      size: 1,
      job_id,
      tags: ['output'],
      created_at,
      updated_at: created_at
    })
    const assets = [
      file('a1', 'job-a', '2026-01-01T00:00:00Z'),
      file('b1', 'job-b', '2026-01-02T00:00:00Z'),
      file('a2', 'job-a', '2026-01-03T00:00:00Z')
    ]

    expect(unflattenOutputAssets(assets, 'asc').map(({ id }) => id)).toEqual([
      'job-a',
      'job-b'
    ])
  })

  it('preserves each output directory type', () => {
    const asset = {
      job_id: 'job-id',
      size: 1,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z'
    }
    const assets = [
      {
        ...asset,
        id: 'temp-id',
        name: 'preview.png',
        tags: ['temp']
      },
      {
        ...asset,
        id: 'output-id',
        name: 'saved.png',
        created_at: '2026-01-01T00:00:01Z',
        updated_at: '2026-01-01T00:00:01Z',
        tags: ['output']
      }
    ] satisfies AssetItem[]

    const [grouped] = unflattenOutputAssets(assets)
    const metadata = getOutputAssetMetadata(grouped.user_metadata)

    expect(metadata?.allOutputs?.map((output) => output.type)).toEqual([
      'temp',
      'output'
    ])
  })

  it('represents the job with a saved output over a preview typed temp only by its URL', () => {
    const asset = {
      job_id: 'job-id',
      size: 1,
      tags: ['output'],
      updated_at: '2026-01-01T00:00:00Z'
    }
    const assets = [
      {
        ...asset,
        id: 'saved-id',
        name: 'saved.png',
        created_at: '2026-01-01T00:00:00Z'
      },
      {
        ...asset,
        id: 'preview-id',
        name: 'preview.png',
        created_at: '2026-01-01T00:00:01Z',
        preview_url: '/api/view?filename=preview.png&type=temp'
      }
    ] satisfies AssetItem[]

    const [grouped] = unflattenOutputAssets(assets)
    const metadata = getOutputAssetMetadata(grouped.user_metadata)

    expect(metadata?.assetId).toBe('saved-id')
    expect(metadata?.allOutputs?.map((output) => output.type)).toEqual([
      'output',
      'temp'
    ])
  })

  it('keeps the subfolder of an output whose metadata names only the subfolder', () => {
    const [grouped] = unflattenOutputAssets([
      {
        id: 'temp-id',
        name: 'single_temp.png',
        job_id: 'job-id',
        size: 1,
        tags: ['output', 'temp'],
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
        user_metadata: { subfolder: 'previews' }
      }
    ] satisfies AssetItem[])
    const metadata = getOutputAssetMetadata(grouped.user_metadata)

    expect(metadata?.subfolder).toBe('previews')
    expect(
      metadata?.allOutputs?.map(({ filename, subfolder, type }) => ({
        filename,
        subfolder,
        type
      }))
    ).toEqual([
      { filename: 'single_temp.png', subfolder: 'previews', type: 'temp' }
    ])
  })

  it.for([
    { loaderPath: 'hdr_00001.exr', hash: undefined, subfolder: '' },
    {
      loaderPath: 'renders/hdr_00001.exr',
      hash: undefined,
      subfolder: 'renders'
    },
    {
      loaderPath: 'archive/renders/hdr_00001.exr',
      hash: undefined,
      subfolder: 'archive/renders'
    },
    { loaderPath: 'renders/hdr_00001.exr', hash: 'blake3:abc', subfolder: '' }
  ])(
    'reads the subfolder "$subfolder" from a local output at $loaderPath with hash $hash',
    ({ loaderPath, hash, subfolder }) => {
      const [grouped] = unflattenOutputAssets([
        {
          id: 'output-id',
          name: 'hdr_00001.exr',
          hash,
          loader_path: loaderPath,
          job_id: 'job-id',
          size: 1,
          tags: ['output'],
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
          user_metadata: {}
        }
      ] satisfies AssetItem[])
      const metadata = getOutputAssetMetadata(grouped.user_metadata)

      expect(metadata?.subfolder).toBe(subfolder)
      expect(
        metadata?.allOutputs?.map((output) => ({
          filename: output.filename,
          subfolder: output.subfolder
        }))
      ).toEqual([{ filename: 'hdr_00001.exr', subfolder }])
    }
  )

  it('keeps the representative asset id apart from same-named outputs', () => {
    const asset = {
      job_id: 'job-id',
      name: 'ComfyUI_00001.glb',
      size: 1,
      tags: ['output'],
      updated_at: '2026-01-01T00:00:00Z'
    }
    const assets = [
      { ...asset, id: 'earlier-id', created_at: '2026-01-01T00:00:00Z' },
      { ...asset, id: 'later-id', created_at: '2026-01-01T00:00:01Z' }
    ] satisfies AssetItem[]

    const [grouped] = unflattenOutputAssets(assets)
    const metadata = getOutputAssetMetadata(grouped.user_metadata)

    expect(grouped.id).toBe('job-id')
    expect(metadata?.assetId).toBe('later-id')
    expect(metadata?.allOutputs?.map((output) => output.assetId)).toEqual([
      'earlier-id',
      'later-id'
    ])
  })
})

describe('getStoredAssetRoot', () => {
  async function jobResultAsset(type: 'input' | 'output' | 'temp') {
    const [asset] = await resolveOutputAssetItems({
      jobId: 'job-1',
      nodeId: '5',
      subfolder: '',
      outputCount: 1,
      allOutputs: [
        {
          filename: 'shot.png',
          subfolder: '',
          type,
          nodeId: '5',
          mediaType: 'images',
          url: 'https://example.com/shot.png'
        }
      ]
    })
    return asset
  }

  it('reports the input root of a job result tagged output', async () => {
    const asset = await jobResultAsset('input')

    expect(asset.tags).toEqual(['output'])
    expect(
      new URLSearchParams(asset.preview_url?.split('?')[1] ?? '').get('type')
    ).toBeNull()
    expect(getStoredAssetRoot(asset)).toBe('input')
  })

  it('reports the temp root', async () => {
    expect(getStoredAssetRoot(await jobResultAsset('temp'))).toBe('temp')
  })

  it('reports the output root', async () => {
    expect(getStoredAssetRoot(await jobResultAsset('output'))).toBe('output')
  })

  it('is undefined for an asset that was not built from a job result', () => {
    expect(
      getStoredAssetRoot(fromPartial({ tags: ['output'] }))
    ).toBeUndefined()
  })
})
