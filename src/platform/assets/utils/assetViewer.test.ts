import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import type { AssetItem } from '@comfyorg/assets-core/schema'
import {
  assetToResultItem,
  resolveAssetViewer
} from '@/platform/assets/utils/assetViewer'

vi.mock(import('@/scripts/api'))

describe('resolveAssetViewer', () => {
  it.for([
    { name: 'ComfyUI_00001_.png', viewer: 'image' },
    { name: 'sub/photo.WEBP', viewer: 'image' },
    { name: 'clip.mp4', viewer: 'video' },
    { name: 'voice.flac', viewer: 'audio' },
    { name: 'notes.txt', viewer: 'text' },
    { name: 'sky.exr', viewer: 'hdr' },
    { name: 'studio.hdr', viewer: 'hdr' },
    { name: 'model.glb', viewer: '3d' },
    { name: 'weights.safetensors', viewer: 'none' },
    { name: 'no-extension', viewer: 'none' },
  ])('opens $name in the $viewer viewer', ({ name, viewer }) => {
    expect(resolveAssetViewer({ name })).toBe(viewer)
  })
})

describe('assetToResultItem', () => {
  it.for([
    { root: 'input', tags: ['input'] },
    { root: 'output', tags: ['output'] },
    { root: 'temp', tags: ['output'] }
  ])('keeps the $root root of the asset', ({ root, tags }) => {
    const asset: AssetItem = fromPartial({
      id: 'asset-1',
      name: 'clip.mp4',
      tags,
      preview_url: `/api/view?filename=clip.mp4&type=${root}&subfolder=`
    })

    expect(assetToResultItem(asset).type).toBe(root)
  })
})
