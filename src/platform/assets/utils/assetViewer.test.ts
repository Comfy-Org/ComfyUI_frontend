import { describe, expect, it } from 'vitest'

import { assetItemSchema } from '@comfyorg/assets-core/schema'
import {
  assetToResultItem,
  resolveAssetViewer
} from '@/platform/assets/utils/assetViewer'
import { resultItemPreviewUrl, resultItemUrl } from '@/utils/resultItemUrl'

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
    { name: 'no-extension', viewer: 'none' }
  ])('opens $name in the $viewer viewer', ({ name, viewer }) => {
    expect(resolveAssetViewer({ name })).toBe(viewer)
  })
})

it('plays a stored video preview while retaining the original file URL', () => {
  const asset = assetItemSchema.parse({
    id: 'original-video',
    name: 'recording.mov',
    created_at: '2026-12-01T10:00:00',
    updated_at: '2026-12-01T10:00:00',
    tags: ['output'],
    preview_id: '01a28de1-f7ec-4396-9f4d-89e5b0d4859e',
    preview_url: 'https://media.example.com/original.mov'
  })

  const result = assetToResultItem(asset)

  expect(resultItemPreviewUrl(result)).toBe(
    '/api/assets/01a28de1-f7ec-4396-9f4d-89e5b0d4859e/content?disposition=inline'
  )
  expect(resultItemUrl(result)).toBe('https://media.example.com/original.mov')
})
