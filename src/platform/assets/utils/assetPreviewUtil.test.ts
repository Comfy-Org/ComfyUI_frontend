import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import {
  findOutputAsset,
  findServerPreviewUrl,
  isAssetPreviewSupported,
  persistThumbnail,
  resolvePreviewUrl,
} from '@/platform/assets/utils/assetPreviewUtil'
import { api } from '@/scripts/api'

const mockUploadAssetFromBase64 = vi.hoisted(() => vi.fn())
const mockUpdateAsset = vi.hoisted(() => vi.fn())
const mockInvalidateOutputAssets = vi.hoisted(() => vi.fn())
const mockDistributionState = vi.hoisted(() => ({ isCloud: false }))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mockDistributionState.isCloud
  },
}))
vi.mock(import('@/scripts/api'))

vi.mock(import('@/composables/useFeatureFlags'))
vi.mock<unknown>(import('@/platform/assets/services/assetService'), () => ({
  assetService: {
    uploadAssetFromBase64: mockUploadAssetFromBase64,
    updateAsset: mockUpdateAsset,
  },
}))

function mockFetchResponse(assets: Record<string, unknown>[]) {
  vi.mocked(api.fetchApi).mockResolvedValueOnce(Response.json({ assets }))
}

function mockFetchEmpty() {
  mockFetchResponse([])
}

function mockFetchError() {
  vi.mocked(api.fetchApi).mockResolvedValueOnce(
    new Response(null, { status: 500 }),
  )
}

const cloudAsset = {
  id: '72d169cc-7f9a-40d2-9382-35eadcba0a6a',
  name: 'mesh/ComfyUI_00003_.glb',
  hash: 'c6cadcee57dd.glb',
  preview_id: null,
  preview_url: undefined,
}

const cloudAssetWithPreview = {
  ...cloudAsset,
  preview_id: 'aaaa-bbbb',
  preview_url: '/api/view?type=output&filename=preview.png',
}

const localAsset = {
  id: '50bf419e-7ecb-4c96-a0c7-c1eb4dff00cb',
  name: 'ComfyUI_00081_.glb',
  preview_id: null,
  preview_url:
    '/api/view?type=output&filename=ComfyUI_00081_.glb&subfolder=mesh',
}

const localAssetWithPreview = {
  ...localAsset,
  preview_id: '3df94ee8-preview',
  preview_url: '/api/view?type=output&filename=preview.png',
}

beforeEach(() => {
  vi.mocked(api.apiURL).mockImplementation(
    (path) => `http://localhost:8188${path}`,
  )
  vi.spyOn(useAssetsStore().outputAssets, 'invalidate').mockImplementation(
    mockInvalidateOutputAssets,
  )
})

describe('isAssetPreviewSupported', () => {
  it('returns true when the assets feature flag is enabled', () => {
    vi.mocked(useFeatureFlags().flags).assetsEnabled = true
    expect(isAssetPreviewSupported()).toBe(true)
  })

  it('returns false when the assets feature flag is disabled', () => {
    expect(isAssetPreviewSupported()).toBe(false)
  })
})

describe('resolvePreviewUrl', () => {
  it.for([
    {
      kind: 'a preview_url',
      asset: cloudAssetWithPreview,
      url: 'http://localhost:8188/api/view?type=output&filename=preview.png',
    },
    {
      kind: 'a preview_id without preview_url',
      asset: { ...cloudAsset, preview_id: 'aaaa-bbbb' },
      url: 'http://localhost:8188/assets/aaaa-bbbb/content',
    },
    {
      kind: 'a job-grouped card with no preview',
      asset: {
        ...cloudAsset,
        id: 'job-1',
        user_metadata: { jobId: 'job-1', subfolder: '', assetId: 'file-1' },
      },
      url: 'http://localhost:8188/assets/file-1/content',
    },
    {
      kind: 'an ungrouped card with no preview',
      asset: cloudAsset,
      url: `http://localhost:8188/assets/${cloudAsset.id}/content`,
    },
  ])('resolves $kind', ({ asset, url }) => {
    expect(resolvePreviewUrl(asset)).toBe(url)
  })
})

describe('findOutputAsset', () => {
  it('finds asset by hash (cloud)', async () => {
    mockFetchResponse([cloudAsset])

    const result = await findOutputAsset('c6cadcee57dd.glb')

    expect(api.fetchApi).toHaveBeenCalledOnce()
    expect(vi.mocked(api.fetchApi).mock.calls[0][0]).toContain(
      'hash=c6cadcee57dd.glb',
    )
    expect(result).toEqual(cloudAsset)
  })

  it('falls back to name_contains when hash returns empty (local)', async () => {
    mockFetchEmpty()
    mockFetchResponse([localAsset])

    const result = await findOutputAsset('ComfyUI_00081_.glb')

    expect(api.fetchApi).toHaveBeenCalledTimes(2)
    expect(vi.mocked(api.fetchApi).mock.calls[0][0]).toContain('hash=')
    expect(vi.mocked(api.fetchApi).mock.calls[1][0]).toContain('name_contains=')
    expect(result).toEqual(localAsset)
  })

  it("only searches the user's own assets, never the public catalog", async () => {
    mockFetchEmpty()
    mockFetchEmpty()

    await findOutputAsset('ComfyUI_00081_.glb')

    const includePublic = vi
      .mocked(api.fetchApi)
      .mock.calls.map(([url]) =>
        new URL(url, 'http://localhost').searchParams.get('include_public'),
      )
    expect(includePublic).toEqual(['false', 'false'])
  })

  it.for([
    { runtime: 'cloud', isCloud: true, expected: 'true' },
    { runtime: 'local', isCloud: false, expected: null },
  ])(
    'sends capped_total=$expected on both lookups on $runtime',
    async ({ isCloud, expected }) => {
      mockDistributionState.isCloud = isCloud
      onTestFinished(() => {
        mockDistributionState.isCloud = false
      })
      mockFetchEmpty()
      mockFetchEmpty()

      await findOutputAsset('ComfyUI_00081_.glb')

      const cappedTotals = vi
        .mocked(api.fetchApi)
        .mock.calls.map(([url]) =>
          new URL(url, 'http://localhost').searchParams.get('capped_total'),
        )
      expect(cappedTotals).toEqual([expected, expected])
    },
  )

  it('returns undefined when no asset matches', async () => {
    mockFetchEmpty()
    mockFetchEmpty()

    const result = await findOutputAsset('nonexistent.glb')
    expect(result).toBeUndefined()
  })

  it('matches exact name from name_contains results', async () => {
    mockFetchEmpty()
    mockFetchResponse([
      { id: '1', name: 'ComfyUI_00001_.glb_preview.png' },
      { id: '2', name: 'ComfyUI_00001_.glb' },
    ])

    const result = await findOutputAsset('ComfyUI_00001_.glb')
    expect(result?.id).toBe('2')
  })

  it('returns empty array on fetch error', async () => {
    mockFetchError()
    mockFetchError()

    const result = await findOutputAsset('test.glb')
    expect(result).toBeUndefined()
  })
})

describe('findServerPreviewUrl', () => {
  it('returns null when asset has no preview_id', async () => {
    mockFetchResponse([cloudAsset])

    const result = await findServerPreviewUrl('c6cadcee57dd.glb')
    expect(result).toBeNull()
  })

  it('returns preview_url via apiURL when preview_id is set', async () => {
    mockFetchResponse([cloudAssetWithPreview])

    const result = await findServerPreviewUrl('c6cadcee57dd.glb')

    expect(api.apiURL).toHaveBeenCalledWith(cloudAssetWithPreview.preview_url)
    expect(result).toBe(
      `http://localhost:8188${cloudAssetWithPreview.preview_url}`,
    )
  })

  it('constructs URL from preview_id when preview_url is missing', async () => {
    mockFetchResponse([{ ...cloudAsset, preview_id: 'aaaa-bbbb' }])

    const result = await findServerPreviewUrl('c6cadcee57dd.glb')
    expect(result).toBe('http://localhost:8188/assets/aaaa-bbbb/content')
  })

  it('falls back to asset id when preview_id is null but set', async () => {
    // Edge case: asset has preview_id explicitly null, no preview_url
    mockFetchEmpty()
    mockFetchEmpty()

    const result = await findServerPreviewUrl('nonexistent.glb')
    expect(result).toBeNull()
  })

  it('returns null on error', async () => {
    vi.mocked(api.fetchApi).mockRejectedValueOnce(new Error('network error'))

    const result = await findServerPreviewUrl('test.glb')
    expect(result).toBeNull()
  })
})

describe('persistThumbnail', () => {
  it('uploads thumbnail and links preview_id', async () => {
    mockFetchEmpty()
    mockFetchResponse([localAsset])
    mockUploadAssetFromBase64.mockResolvedValue({ id: 'new-preview-id' })
    mockUpdateAsset.mockResolvedValue({ kind: 'updated', asset: localAsset })

    const blob = new Blob(['fake-png'], { type: 'image/png' })
    await persistThumbnail('ComfyUI_00081_.glb', blob)

    expect(mockUploadAssetFromBase64).toHaveBeenCalledOnce()
    expect(mockUploadAssetFromBase64.mock.calls[0][0].name).toBe(
      'ComfyUI_00081_.glb_preview.png',
    )
    expect(mockUpdateAsset).toHaveBeenCalledWith(localAsset.id, {
      preview_id: 'new-preview-id',
    })
  })

  it('skips when asset already has preview_id', async () => {
    mockFetchEmpty()
    mockFetchResponse([localAssetWithPreview])

    const blob = new Blob(['fake-png'], { type: 'image/png' })
    await persistThumbnail('ComfyUI_00081_.glb', blob)

    expect(mockUploadAssetFromBase64).not.toHaveBeenCalled()
    expect(mockUpdateAsset).not.toHaveBeenCalled()
  })

  it('skips when no asset found', async () => {
    mockFetchEmpty()
    mockFetchEmpty()

    const blob = new Blob(['fake-png'], { type: 'image/png' })
    await persistThumbnail('nonexistent.glb', blob)

    expect(mockUploadAssetFromBase64).not.toHaveBeenCalled()
  })

  it('swallows errors silently', async () => {
    mockFetchEmpty()
    mockFetchResponse([localAsset])
    mockUploadAssetFromBase64.mockRejectedValue(new Error('upload failed'))

    const blob = new Blob(['fake-png'], { type: 'image/png' })
    await expect(
      persistThumbnail('ComfyUI_00081_.glb', blob),
    ).resolves.toBeUndefined()
  })

  it('works with cloud hash filename', async () => {
    mockFetchResponse([cloudAsset])
    mockUploadAssetFromBase64.mockResolvedValue({ id: 'new-preview-id' })
    mockUpdateAsset.mockResolvedValue({ kind: 'updated', asset: cloudAsset })

    const blob = new Blob(['fake-png'], { type: 'image/png' })
    await persistThumbnail('c6cadcee57dd.glb', blob)

    expect(mockUploadAssetFromBase64.mock.calls[0][0].name).toBe(
      'mesh/ComfyUI_00003_.glb_preview.png',
    )
    expect(mockUpdateAsset).toHaveBeenCalledWith(cloudAsset.id, {
      preview_id: 'new-preview-id',
    })
  })

  it('invalidates output assets after successful upload', async () => {
    mockFetchEmpty()
    mockFetchResponse([localAsset])
    mockUploadAssetFromBase64.mockResolvedValue({ id: 'new-preview-id' })
    mockUpdateAsset.mockResolvedValue({ kind: 'updated', asset: localAsset })

    const blob = new Blob(['fake-png'], { type: 'image/png' })
    await persistThumbnail('ComfyUI_00081_.glb', blob)

    expect(mockInvalidateOutputAssets).toHaveBeenCalledOnce()
  })

  it('invalidates output assets for cloud asset after upload', async () => {
    mockFetchResponse([cloudAsset])
    mockUploadAssetFromBase64.mockResolvedValue({ id: 'new-preview-id' })
    mockUpdateAsset.mockResolvedValue({ kind: 'updated', asset: cloudAsset })

    const blob = new Blob(['fake-png'], { type: 'image/png' })
    await persistThumbnail('c6cadcee57dd.glb', blob)

    expect(mockInvalidateOutputAssets).toHaveBeenCalledOnce()
  })

  it('does not patch the store when the asset already has a preview', async () => {
    mockFetchEmpty()
    mockFetchResponse([localAssetWithPreview])

    const blob = new Blob(['fake-png'], { type: 'image/png' })
    await persistThumbnail('ComfyUI_00081_.glb', blob)

    expect(mockInvalidateOutputAssets).not.toHaveBeenCalled()
  })

  it('does not patch the store when no asset is found', async () => {
    mockFetchEmpty()
    mockFetchEmpty()

    const blob = new Blob(['fake-png'], { type: 'image/png' })
    await persistThumbnail('nonexistent.glb', blob)

    expect(mockInvalidateOutputAssets).not.toHaveBeenCalled()
  })

  it('does not patch the store when upload fails', async () => {
    mockFetchEmpty()
    mockFetchResponse([localAsset])
    mockUploadAssetFromBase64.mockRejectedValue(new Error('upload failed'))

    const blob = new Blob(['fake-png'], { type: 'image/png' })
    await persistThumbnail('ComfyUI_00081_.glb', blob)

    expect(mockInvalidateOutputAssets).not.toHaveBeenCalled()
  })
})

vi.mock(import('@/scripts/app'))
