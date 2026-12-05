import { describe, expect, it } from 'vitest'

import {
  shareCover,
  shareExample
} from '@/platform/cloud/signedOutPreview/shareExample'

const HUB = 'https://comfy-hub-assets.comfy.org'
const RESIZE = '/cdn-cgi/image/width=640,format=auto,quality=82'

describe('the picture URL of an image cover', () => {
  it.for([
    {
      title: 'a Hub upload goes through the Cloudflare resize path',
      url: `${HUB}/uploads/cover.png`,
      want: `${HUB}${RESIZE}/uploads/cover.png`
    },
    {
      title: 'a Hub upload with a query loses the query',
      url: `${HUB}/uploads/cover.png?v=2`,
      want: `${HUB}${RESIZE}/uploads/cover.png`
    },
    {
      title: 'an already resized Hub URL is kept',
      url: `${HUB}${RESIZE}/uploads/cover.png`,
      want: `${HUB}${RESIZE}/uploads/cover.png`
    },
    {
      title: 'another host is kept as is',
      url: 'https://storage.googleapis.com/bucket/cover.png',
      want: 'https://storage.googleapis.com/bucket/cover.png'
    },
    {
      title: 'a look-alike host is kept as is',
      url: 'https://comfy-hub-assets.comfy.org.evil.example/uploads/cover.png',
      want: 'https://comfy-hub-assets.comfy.org.evil.example/uploads/cover.png'
    },
    {
      title: 'a relative path is kept as is',
      url: '/uploads/cover.png',
      want: '/uploads/cover.png'
    }
  ])('$title', ({ url, want }) => {
    expect(
      shareExample({ thumbnail_type: 'image', thumbnail_url: url })
    ).toEqual({ kind: 'image', src: want })
  })
})

describe('shareExample', () => {
  it('shows an image cover resized', () => {
    expect(
      shareExample({
        thumbnail_type: 'image',
        thumbnail_url: `${HUB}/uploads/cover.png`
      })
    ).toEqual({ kind: 'image', src: `${HUB}${RESIZE}/uploads/cover.png` })
  })

  it('shows the after picture of a comparison cover, resized', () => {
    expect(
      shareExample({
        thumbnail_type: 'image_comparison',
        thumbnail_url: `${HUB}/uploads/before.png`,
        thumbnail_comparison_url: `${HUB}/uploads/after.png`
      })
    ).toEqual({ kind: 'image', src: `${HUB}${RESIZE}/uploads/after.png` })
  })

  it('falls back to the cover of a comparison with no after picture', () => {
    expect(
      shareExample({
        thumbnail_type: 'image_comparison',
        thumbnail_url: `${HUB}/uploads/before.png`
      })
    ).toEqual({ kind: 'image', src: `${HUB}${RESIZE}/uploads/before.png` })
  })

  it('plays a video cover from its own URL, not resized', () => {
    expect(
      shareExample({
        thumbnail_type: 'video',
        thumbnail_url: `${HUB}/uploads/cover.mp4`
      })
    ).toEqual({ kind: 'video', src: `${HUB}/uploads/cover.mp4` })
  })

  it('treats a cover with no type as a picture', () => {
    expect(
      shareExample({ thumbnail_url: 'https://cdn.example.com/cover.webp' })
    ).toEqual({ kind: 'image', src: 'https://cdn.example.com/cover.webp' })
  })

  it.for([
    { title: 'no cover', share: {} },
    { title: 'an empty cover URL', share: { thumbnail_url: '' } },
    {
      title: 'a video type with no URL',
      share: { thumbnail_type: 'video' }
    },
    { title: 'a cover URL that is not text', share: { thumbnail_url: 42 } }
  ])('has no example for $title', ({ share }) => {
    expect(shareExample(share)).toBeUndefined()
  })
})

describe('shareCover', () => {
  it('keeps the three cover fields of a share read', () => {
    expect(
      shareCover({
        thumbnail_type: 'image_comparison',
        thumbnail_url: `${HUB}/uploads/before.png`,
        thumbnail_comparison_url: `${HUB}/uploads/after.png`
      })
    ).toEqual({
      thumbnail_type: 'image_comparison',
      thumbnail_url: `${HUB}/uploads/before.png`,
      thumbnail_comparison_url: `${HUB}/uploads/after.png`
    })
  })

  it('leaves out empty fields', () => {
    expect(
      shareCover({
        thumbnail_type: null,
        thumbnail_url: `${HUB}/uploads/cover.png`,
        thumbnail_comparison_url: ''
      })
    ).toEqual({ thumbnail_url: `${HUB}/uploads/cover.png` })
  })

  it.for([{}, { thumbnail_type: 'image' }, { thumbnail_url: '' }])(
    'has no cover without a cover URL: %o',
    (share) => {
      expect(shareCover(share)).toBeUndefined()
    }
  )
})
