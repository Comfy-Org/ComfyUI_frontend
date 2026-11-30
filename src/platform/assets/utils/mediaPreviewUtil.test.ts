import { describe, expect, it } from 'vitest'

import { mapInputFileToAssetItem } from '@/platform/assets/adapters/outputAssetMappers'

import { assetPreview } from './mediaPreviewUtil'

describe('assetPreview', () => {
  it.for([
    {
      scenario: 'image thumbnail takes precedence over original',
      asset: {
        name: 'photo.png',
        thumbnail_url: '/thumb.png',
        preview_url: '/original.png'
      },
      expected: { src: '/thumb.png', mediaType: 'image', dimensions: 'unknown' }
    },
    {
      scenario: 'original image permits natural dimensions',
      asset: { name: 'photo.png', preview_url: '/original.png' },
      expected: {
        src: '/original.png',
        mediaType: 'image',
        dimensions: undefined
      }
    },
    {
      scenario:
        'identical thumbnail and original URL permit natural dimensions',
      asset: {
        name: 'photo.png',
        thumbnail_url: '/original.png',
        preview_url: '/original.png'
      },
      expected: {
        src: '/original.png',
        mediaType: 'image',
        dimensions: undefined
      }
    },
    {
      scenario: 'metadata dimensions describe the original behind a thumbnail',
      asset: {
        name: 'photo.png',
        thumbnail_url: '/thumb.png',
        metadata: { width: 2048, height: 1024 }
      },
      expected: {
        src: '/thumb.png',
        mediaType: 'image',
        dimensions: { width: 2048, height: 1024 }
      }
    },
    {
      scenario: 'video uses playable media rather than its poster',
      asset: {
        name: 'clip.mp4',
        thumbnail_url: '/poster.png',
        preview_url: '/clip.mp4'
      },
      expected: { src: '/clip.mp4', mediaType: 'video', dimensions: undefined }
    },
    {
      scenario: 'HDR stored preview wins over thumbnail',
      asset: {
        name: 'sky.exr',
        preview_id: 'hdr-poster',
        thumbnail_url: '/thumb.png',
        preview_url: '/sky.exr'
      },
      expected: {
        src: '/api/assets/hdr-poster/content?disposition=inline',
        mediaType: 'image',
        dimensions: 'unknown'
      }
    },
    {
      scenario: 'HDR accepts a safe thumbnail',
      asset: {
        name: 'sky.hdr',
        thumbnail_url: '/thumb.png',
        preview_url: '/sky.hdr'
      },
      expected: { src: '/thumb.png', mediaType: 'image', dimensions: 'unknown' }
    },
    {
      scenario: 'HDR skips a raw thumbnail in favor of a safe preview',
      asset: {
        name: 'sky.exr',
        thumbnail_url: '/api/view?filename=sky.exr',
        preview_url: '/preview.png'
      },
      expected: {
        src: '/preview.png',
        mediaType: 'image',
        dimensions: undefined
      }
    },
    {
      scenario: 'HDR input mapper keeps the raw original out of the preview',
      asset: mapInputFileToAssetItem('sky.exr', 0),
      expected: { src: undefined, mediaType: 'image' }
    },
    {
      scenario: 'HDR rejects raw URLs in both rendition fields',
      asset: {
        name: 'sky.exr',
        thumbnail_url: '/sky.exr',
        preview_url: '/api/view?filename=sky.hdr'
      },
      expected: { src: undefined, mediaType: 'image' }
    },
    {
      scenario: 'mesh does not render its raw file as an image',
      asset: { name: 'model.glb', preview_url: '/model.glb' },
      expected: { src: undefined, mediaType: '3D' }
    },
    {
      scenario: 'text does not render its raw file as an image',
      asset: { name: 'notes.txt', preview_url: '/notes.txt' },
      expected: { src: undefined, mediaType: 'text' }
    }
  ])('$scenario', ({ asset, expected }) => {
    expect(assetPreview(asset)).toMatchObject(expected)
  })
})
