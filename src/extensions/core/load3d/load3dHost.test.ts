import type { AssetItem } from '@comfyorg/assets-core/schema'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { load3dHost } from '@/extensions/core/load3d/load3dHost'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import {
  findOutputAsset,
  isAssetPreviewSupported,
} from '@/platform/assets/utils/assetPreviewUtil'

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))
vi.mock(import('@/platform/assets/utils/assetPreviewUtil'), () => ({
  findOutputAsset: vi.fn(),
  isAssetPreviewSupported: vi.fn(),
}))

describe('load3dHost.resolveImageURL', () => {
  it.for([
    {
      uploadPath: 'bg.png',
      url: '/api/view?filename=bg.png&type=input&subfolder=&',
    },
    {
      uploadPath: '3d/scenes/bg.png',
      url: '/api/view?filename=bg.png&type=input&subfolder=3d/scenes&',
    },
    {
      uploadPath: 'temp/out.png',
      url: '/api/view?filename=out.png&type=temp&subfolder=&',
    },
    {
      uploadPath: 'output/render.png',
      url: '/api/view?filename=render.png&type=output&subfolder=&',
    },
  ])('resolves $uploadPath to an API view URL', ({ uploadPath, url }) => {
    expect(load3dHost.resolveImageURL(uploadPath)).toBe(url)
  })
})

describe('load3dHost.getDisplayFileName', () => {
  const storedHash = `blake3:${'a'.repeat(64)}`
  const unloadedHash = `blake3:${'b'.repeat(64)}`

  beforeEach(() => {
    vi.spyOn(useAssetsStore().inputAssets, 'items', 'get').mockReturnValue([
      fromPartial<AssetItem>({
        id: 'tiger',
        name: '3d/tiger.glb',
        hash: storedHash,
        tags: ['input'],
      }),
    ])
  })

  it.for([true, false])(
    'names a stored asset from the store without a backend lookup when assets support is %s',
    async (assetsSupported) => {
      vi.mocked(isAssetPreviewSupported).mockReturnValue(assetsSupported)

      expect(await load3dHost.getDisplayFileName?.(storedHash)).toBe(
        '3d/tiger.glb',
      )
      expect(findOutputAsset).not.toHaveBeenCalled()
    },
  )

  it.for([
    {
      asset: { id: 'fox', name: 'scenes/fox.fbx' },
      display: 'scenes/fox.fbx',
    },
    { asset: undefined, display: undefined },
  ])(
    'looks an unloaded asset up by hash on the backend and returns $display',
    async ({ asset, display }) => {
      vi.mocked(isAssetPreviewSupported).mockReturnValue(true)
      vi.mocked(findOutputAsset).mockResolvedValue(asset)

      expect(await load3dHost.getDisplayFileName?.(unloadedHash)).toBe(display)
      expect(findOutputAsset).toHaveBeenCalledWith(unloadedHash)
    },
  )

  it('keeps an unloaded name without a backend lookup when assets are unsupported', async () => {
    vi.mocked(isAssetPreviewSupported).mockReturnValue(false)

    expect(await load3dHost.getDisplayFileName?.(unloadedHash)).toBe(
      unloadedHash,
    )
    expect(findOutputAsset).not.toHaveBeenCalled()
  })
})
