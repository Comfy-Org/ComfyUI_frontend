import { describe, expect, it } from 'vitest'

import { resolveAssetViewer } from '@/platform/assets/utils/assetViewer'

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
