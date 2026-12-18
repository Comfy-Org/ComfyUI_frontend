import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import type { AssetItem } from '@comfyorg/assets-core/schema'
import { load3dHost } from '@/extensions/core/load3d/load3dHost'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))

describe('load3dHost.resolveImageURL', () => {
  it.for([
    {
      uploadPath: 'bg.png',
      url: '/api/view?filename=bg.png&type=input&subfolder=&'
    },
    {
      uploadPath: '3d/scenes/bg.png',
      url: '/api/view?filename=bg.png&type=input&subfolder=3d/scenes&'
    },
    {
      uploadPath: 'temp/out.png',
      url: '/api/view?filename=out.png&type=temp&subfolder=&'
    },
    {
      uploadPath: 'output/render.png',
      url: '/api/view?filename=render.png&type=output&subfolder=&'
    }
  ])('resolves $uploadPath to an API view URL', ({ uploadPath, url }) => {
    expect(load3dHost.resolveImageURL(uploadPath)).toBe(url)
  })
})

describe('load3dHost.getDisplayFileName', () => {
  it.for([
    { served: `blake3:${'a'.repeat(64)}`, display: '3d/tiger.glb' },
    { served: 'unknown-hash', display: 'unknown-hash' }
  ])('maps $served to $display', ({ served, display }) => {
    vi.spyOn(useAssetsStore().inputAssets, 'items', 'get').mockReturnValue([
      fromPartial<AssetItem>({
        id: 'tiger',
        name: '3d/tiger.glb',
        hash: `blake3:${'a'.repeat(64)}`,
        tags: ['input']
      })
    ])

    expect(load3dHost.getDisplayFileName?.(served)).toBe(display)
  })
})
