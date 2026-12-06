import { fireEvent, render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import * as VueUse from '@vueuse/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import type { MediaPreview } from '@/platform/assets/utils/mediaPreviewUtil'

import FormDropdownMenuItem from './FormDropdownMenuItem.vue'
import type { FormDropdownMenuItemProps } from './types'

const mockFindServerPreviewUrl = vi.hoisted(() => vi.fn())
const mockIsAssetPreviewSupported = vi.hoisted(() => vi.fn(() => true))
const intersectionCallbacks: Array<
  (entries: Array<{ isIntersecting: boolean }>) => void
> = []

vi.mock(import('@/platform/assets/utils/assetPreviewUtil'), () => ({
  findServerPreviewUrl: (name: string) => mockFindServerPreviewUrl(name),
  isAssetPreviewSupported: () => mockIsAssetPreviewSupported()
}))

vi.mock(import('@vueuse/core'), { spy: true })

beforeEach(() => {
  vi.mocked(VueUse.useIntersectionObserver).mockImplementation((_ref, cb) => {
    intersectionCallbacks.push((entries) => {
      cb(
        entries.map((entry) =>
          Object.assign(new IntersectionObserverEntry(), entry)
        ),
        new IntersectionObserver(() => {})
      )
    })
    return {
      stop: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      isActive: computed(() => true),
      isSupported: computed(() => true)
    }
  })
})

const selectedLabel = 'Selected'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: { g: { selected: selectedLabel } } }
})

const imagePreview = (src?: string): MediaPreview => ({
  src,
  icon: 'icon-[lucide--image]',
  mediaType: 'image'
})

function renderItem(
  props: Partial<FormDropdownMenuItemProps> = {},
  listeners: Record<string, (...args: unknown[]) => void> = {}
) {
  return render(FormDropdownMenuItem, {
    global: { plugins: [i18n] },
    props: {
      index: 0,
      selected: false,
      preview: imagePreview(),
      name: 'item_name',
      layout: 'list',
      ...props
    },
    attrs: listeners
  })
}

function fireIntersection(isIntersecting = true) {
  for (const cb of intersectionCallbacks) {
    cb([{ isIntersecting }])
  }
}

describe('FormDropdownMenuItem', () => {
  beforeEach(() => {
    intersectionCallbacks.length = 0
    mockIsAssetPreviewSupported.mockReset().mockReturnValue(true)
  })

  describe('Label and name', () => {
    it('renders name when no label is provided', () => {
      renderItem({ name: 'alpha' })
      expect(screen.getByText('alpha')).toBeInTheDocument()
    })

    it('prefers label over name when both are provided', () => {
      renderItem({ name: 'alpha', label: 'Alpha Display' })
      expect(screen.getByText('Alpha Display')).toBeInTheDocument()
      expect(screen.queryByText('alpha')).toBeNull()
    })
  })

  describe('Media rendering', () => {
    it.for([
      {
        mediaType: 'image',
        icon: 'icon-[lucide--image]',
        getMedia: () => screen.getByRole('img', { name: 'item_name' })
      },
      {
        mediaType: 'video',
        icon: 'icon-[lucide--video]',
        getMedia: () => screen.getByLabelText('item_name')
      }
    ] satisfies {
      mediaType: MediaPreview['mediaType']
      icon: string
      getMedia: () => HTMLElement
    }[])(
      'replaces failed $mediaType with its icon and recovers for a new src',
      async ({ mediaType, icon, getMedia }) => {
        const preview = { src: '/broken', mediaType, icon }
        const { rerender } = renderItem({ preview })

        await fireEvent.error(getMedia())

        expect(
          screen.getByTestId('dropdown-item-media-placeholder')
        ).toContainHTML(`<i class="${icon} size-8 text-muted-foreground"></i>`)

        await rerender({ preview: { ...preview, src: '/replacement' } })

        expect(getMedia()).toHaveAttribute('src', '/replacement')
        expect(
          screen.queryByTestId('dropdown-item-media-placeholder')
        ).not.toBeInTheDocument()
      }
    )

    it.for([
      {
        scenario: 'original image',
        dimensions: undefined,
        expected: '512 x 512'
      },
      { scenario: 'separate thumbnail', dimensions: 'unknown', expected: null },
      {
        scenario: 'metadata overrides thumbnail size',
        dimensions: { width: 2048, height: 1536 },
        expected: '2048 x 1536'
      }
    ] satisfies {
      scenario: string
      dimensions: MediaPreview['dimensions']
      expected: string | null
    }[])(
      'shows original dimensions for $scenario',
      async ({ dimensions, expected }) => {
        renderItem({ preview: { ...imagePreview('/thumb.png'), dimensions } })
        const image = screen.getByRole('img', { name: 'item_name' })
        Object.defineProperties(image, {
          naturalWidth: { value: 512 },
          naturalHeight: { value: 512 }
        })

        await fireEvent.load(image)

        expect(screen.queryByText(/\d+ x \d+/)?.textContent ?? null).toBe(
          expected
        )
      }
    )

    it('renders an img tag for an image thumbnail', () => {
      renderItem({ preview: imagePreview('/p.png'), name: 'pic' })
      const img = screen.getByRole('img', { name: 'pic' })
      expect(img).toHaveAttribute('src', '/p.png')
    })

    it('renders a video tag for a video thumbnail', () => {
      renderItem({
        preview: {
          src: '/v.mp4',
          icon: 'icon-[lucide--video]',
          mediaType: 'video'
        },
        name: 'clip'
      })
      const video = screen.getByLabelText('clip')
      expect(video.tagName).toBe('VIDEO')
      expect(video).toHaveAttribute('src', '/v.mp4')
    })

    it('renders the placeholder instead of media when there is no src', () => {
      renderItem({ preview: imagePreview() })
      expect(screen.queryByRole('img', { name: 'item_name' })).toBeNull()
      expect(
        screen.getByTestId('dropdown-item-media-placeholder')
      ).toBeInTheDocument()
    })

    it('omits media area entirely for list-small layout', () => {
      renderItem({ preview: imagePreview('/p.png'), layout: 'list-small' })
      expect(screen.queryByRole('img', { name: 'item_name' })).toBeNull()
    })

    it('does not look up mesh preview for a non-mesh item', async () => {
      renderItem({ preview: imagePreview('/preview.png'), name: 'pic.png' })
      fireIntersection(true)
      await nextTick()
      expect(mockFindServerPreviewUrl).not.toHaveBeenCalled()
    })
  })

  describe('Mesh thumbnail resolution', () => {
    it.for(['3d/sub/model.glb', 'mesh/model.glb [output]'])(
      'renders the basename preview for %s after intersection',
      async (name) => {
        mockFindServerPreviewUrl.mockImplementation(async (filename: string) =>
          filename === 'model.glb' ? '/api/preview/resolved.png' : null
        )
        renderItem({
          name,
          preview: { icon: 'icon-[lucide--box]', mediaType: '3D' }
        })
        fireIntersection(true)
        expect(await screen.findByAltText(name)).toHaveAttribute(
          'src',
          '/api/preview/resolved.png'
        )
      }
    )

    it('skips lookup when asset preview is unsupported', async () => {
      mockIsAssetPreviewSupported.mockReturnValue(false)
      renderItem({
        name: '3d/model.glb',
        preview: { icon: 'icon-[lucide--box]', mediaType: '3D' }
      })
      fireIntersection(true)
      await nextTick()
      expect(mockFindServerPreviewUrl).not.toHaveBeenCalled()
    })

    it('only looks up once for repeated intersection events', async () => {
      mockFindServerPreviewUrl.mockResolvedValue(null)
      renderItem({
        name: '3d/model.glb',
        preview: { icon: 'icon-[lucide--box]', mediaType: '3D' }
      })
      fireIntersection(true)
      fireIntersection(true)
      fireIntersection(true)
      await nextTick()
      expect(mockFindServerPreviewUrl).toHaveBeenCalledTimes(1)
    })

    it('does not look up when not yet intersecting', async () => {
      renderItem({
        name: '3d/model.glb',
        preview: { icon: 'icon-[lucide--box]', mediaType: '3D' }
      })
      fireIntersection(false)
      await nextTick()
      expect(mockFindServerPreviewUrl).not.toHaveBeenCalled()
    })
  })

  describe('Events', () => {
    it('emits click with index when the row is clicked', async () => {
      const onClick = vi.fn()
      renderItem({ index: 3 }, { onClick })
      const user = userEvent.setup()
      await user.click(screen.getByText('item_name'))
      expect(onClick).toHaveBeenCalledWith(3)
    })

    it('emits mediaLoad when the image finishes loading', async () => {
      const onMediaLoad = vi.fn()
      renderItem(
        { preview: imagePreview('/p.png'), name: 'pic' },
        { onMediaLoad }
      )
      await fireEvent.load(screen.getByRole('img', { name: 'pic' }))
      expect(onMediaLoad).toHaveBeenCalledTimes(1)
    })
  })

  describe('Selected state', () => {
    it('renders a selection indicator when selected is true', () => {
      renderItem({ selected: true })
      expect(screen.getByLabelText(selectedLabel)).toBeInTheDocument()
    })

    it('does not render the selection indicator when selected is false', () => {
      renderItem({ selected: false })
      expect(screen.queryByLabelText(selectedLabel)).toBeNull()
    })
  })
})
