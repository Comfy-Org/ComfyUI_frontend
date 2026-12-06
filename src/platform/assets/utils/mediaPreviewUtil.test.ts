import { describe, expect, it } from 'vitest'

import { assetPreview } from './mediaPreviewUtil'

describe('assetPreview', () => {
  it.for([
    {
      scenario: 'server thumbnail takes precedence over original media',
      asset: {
        name: 'opaque-id',
        mime_type: 'video/mp4',
        thumbnail_url: '/thumbnail',
        preview_url: '/original'
      },
      expected: { src: '/thumbnail', mediaType: 'image', dimensions: 'unknown' }
    },
    {
      scenario: 'stored preview works for any asset type',
      asset: {
        name: 'weights.safetensors',
        mime_type: 'application/octet-stream',
        preview_id: 'stored-preview',
        thumbnail_url: '/thumbnail',
        preview_url: '/original'
      },
      expected: {
        src: '/api/assets/stored-preview/content?disposition=inline',
        mediaType: 'image',
        dimensions: 'unknown'
      }
    },
    {
      scenario: 'explicit preview works for a non-media asset',
      asset: {
        name: 'opaque-id',
        mime_type: 'application/octet-stream',
        preview_url: '/preview'
      },
      expected: { src: '/preview', mediaType: 'other' }
    },
    {
      scenario: 'original media permits natural dimensions',
      asset: {
        name: 'opaque-id',
        mime_type: 'image/png',
        preview_url: '/original'
      },
      expected: { src: '/original', mediaType: 'image', dimensions: undefined }
    },
    {
      scenario: 'identical thumbnail and original permit natural dimensions',
      asset: {
        name: 'opaque-id',
        mime_type: 'image/png',
        thumbnail_url: '/original',
        preview_url: '/original'
      },
      expected: { src: '/original', mediaType: 'image', dimensions: undefined }
    },
    {
      scenario: 'metadata describes the original behind a thumbnail',
      asset: {
        name: 'opaque-id',
        mime_type: 'image/png',
        thumbnail_url: '/thumbnail',
        metadata: { width: 2048, height: 1024 }
      },
      expected: {
        src: '/thumbnail',
        mediaType: 'image',
        dimensions: { width: 2048, height: 1024 }
      }
    },
    {
      scenario: 'audio without a server preview has no image source',
      asset: { name: 'photo.png', mime_type: 'audio/wav' },
      expected: { src: undefined, mediaType: 'audio' }
    },
    {
      scenario: 'generic file without a server preview has no image source',
      asset: { name: 'photo.png', mime_type: 'application/octet-stream' },
      expected: { src: undefined, mediaType: 'other' }
    }
  ])('$scenario', ({ asset, expected }) => {
    expect(assetPreview(asset)).toMatchObject(expected)
  })
})
