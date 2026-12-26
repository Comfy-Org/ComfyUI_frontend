import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { describe, expect, it, vi } from 'vitest'

import { api } from '@/scripts/api'
import { resultItemPreviewUrl } from '@/utils/resultItemUrl'

const distribution = vi.hoisted(() => ({ isCloud: false }))

vi.mock(import('@/platform/distribution/types'), () => ({
  DISTRIBUTION: 'localhost' as const,
  isDesktop: false,
  get isCloud() {
    return distribution.isCloud
  },
  isNightly: false,
}))

function resultItem(
  overrides: Partial<AugmentedResultItem>,
): AugmentedResultItem {
  return {
    filename: 'out.png',
    subfolder: '',
    type: 'output',
    nodeId: '3',
    mediaType: 'images',
    ...overrides,
  }
}

describe('resultItemPreviewUrl', () => {
  it.for([
    { filename: 'output.PNG', supportsResize: true, expected: '128' },
    { filename: 'frame.jpeg', supportsResize: true, expected: '128' },
    { filename: 'output.png', supportsResize: false, expected: null },
    { filename: 'image.webp', supportsResize: true, expected: null },
    { filename: 'movie.mp4', supportsResize: true, expected: null },
  ])(
    'requests a local thumbnail for $filename with resize support $supportsResize',
    ({ filename, supportsResize, expected }) => {
      const supports = vi
        .spyOn(api, 'serverSupportsFeature')
        .mockImplementation(
          (flag) => flag === 'view_image_resize' && supportsResize,
        )
      try {
        const item = resultItem({ filename })
        const url = new URL(
          resultItemPreviewUrl(item, { localThumbnailSize: 128 }),
          window.location.origin,
        )
        expect(url.searchParams.get('res')).toBe(expected)
        const full = new URL(
          resultItemPreviewUrl(item, {
            fullRes: true,
            localThumbnailSize: 128,
          }),
          window.location.origin,
        )
        expect(full.searchParams.has('res')).toBe(false)
      } finally {
        supports.mockRestore()
      }
    },
  )

  it('keeps the original URL and its revision when requesting full resolution', () => {
    const item = resultItem({
      url: '/api/view?filename=out.png&type=output&rand=second',
      previewUrl:
        '/api/view?filename=out.png&type=output&preview=webp;75&rand=second',
    })
    expect(resultItemPreviewUrl(item, { fullRes: true })).toBe(item.url)
    expect(
      resultItemPreviewUrl(item, {
        previewFormat: '&preview=webp;75',
        rand: '&rand=ignored',
      }),
    ).toBe(item.previewUrl)
  })

  it('keeps the cloud image preview size for queue thumbnails', () => {
    distribution.isCloud = true
    try {
      const url = new URL(
        resultItemPreviewUrl(resultItem({}), { localThumbnailSize: 128 }),
        window.location.origin,
      )
      expect(url.searchParams.get('res')).toBe('512')
    } finally {
      distribution.isCloud = false
    }
  })

  it('applies preview format and output revision to generated URLs', () => {
    const url = new URL(
      resultItemPreviewUrl(resultItem({ filename: 'out.png' }), {
        previewFormat: '&preview=webp;75',
        rand: '&rand=revision-2',
      }),
      window.location.origin,
    )

    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      filename: 'out.png',
      type: 'output',
      subfolder: '',
      preview: 'webp;75',
      rand: 'revision-2',
    })
  })

  it.for([
    {
      filename: 'render.exr',
      preview_id: 'p1',
      pathname: '/api/assets/p1/content',
    },
    {
      filename: 'render.HDR',
      preview_id: 'p1',
      pathname: '/api/assets/p1/content',
    },
    { filename: 'render.png', preview_id: 'p1', pathname: '/api/view' },
  ])(
    'resolves $filename with preview_id $preview_id to $pathname',
    ({ filename, preview_id, pathname }) => {
      const url = new URL(
        resultItemPreviewUrl(resultItem({ filename, preview_id })),
        window.location.origin,
      )
      expect(url.pathname).toBe(pathname)
    },
  )

  it('resolves no preview for an HDR output without a stored preview', () => {
    expect(
      resultItemPreviewUrl(resultItem({ filename: 'render.exr' }), {
        previewFormat: '&preview=webp;75',
        rand: '&rand=ignored',
      }),
    ).toBe('')
  })
})
