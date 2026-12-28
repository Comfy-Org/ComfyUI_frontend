import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import type { PropType } from 'vue'
import { createI18n } from 'vue-i18n'

import MediaLightbox from './MediaLightbox.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: {
        close: 'Close',
        gallery: 'Gallery',
        previous: 'Previous',
        next: 'Next',
        videoFailedToLoad: 'Video failed to load',
        textFailedToLoad: 'Text failed to load',
      },
    },
  },
})

type MockResultItem = AugmentedResultItem & {
  id?: string
}

describe('MediaLightbox', () => {
  const resultProp = {
    result: { type: Object as PropType<AugmentedResultItem>, required: true },
  } as const

  const mockComfyImage = {
    name: 'ComfyImage',
    template: '<div class="mock-comfy-image" data-testid="comfy-image"></div>',
    props: {
      src: { type: String, required: true },
      contain: { type: Boolean, default: false },
      alt: { type: String, default: '' },
    },
  }

  const mockResultVideo = {
    name: 'ResultVideo',
    template:
      '<div class="mock-result-video" data-testid="result-video"></div>',
    props: resultProp,
  }

  const mockResultAudio = {
    name: 'ResultAudio',
    template:
      '<div class="mock-result-audio" data-testid="result-audio"></div>',
    props: resultProp,
  }

  const mockGalleryItems: MockResultItem[] = [
    {
      filename: 'image1.jpg',
      subfolder: 'outputs',
      type: 'output',
      nodeId: '123',
      mediaType: 'images',
      url: 'image1.jpg',
      id: '1',
    },
    {
      filename: 'image2.jpg',
      subfolder: 'outputs',
      type: 'output',
      nodeId: '456',
      mediaType: 'images',
      url: 'image2.jpg',
      id: '2',
    },
    {
      filename: 'image3.jpg',
      subfolder: 'outputs',
      type: 'output',
      nodeId: '789',
      mediaType: 'images',
      url: 'image3.jpg',
      id: '3',
    },
  ]

  const renderGallery = (props = {}, stubs = {}) => {
    const onUpdateActiveIndex = vi.fn()
    const user = userEvent.setup()
    const { rerender, container } = render(MediaLightbox, {
      global: {
        plugins: [i18n],
        components: {
          ComfyImage: mockComfyImage,
          ResultVideo: mockResultVideo,
          ResultAudio: mockResultAudio,
        },
        stubs: {
          teleport: true,
          ...stubs,
        },
      },
      props: {
        allGalleryItems: mockGalleryItems,
        activeIndex: 0,
        'onUpdate:activeIndex': onUpdateActiveIndex,
        ...props,
      },
      container: document.body.appendChild(document.createElement('div')),
    })
    return { user, onUpdateActiveIndex, rerender, container }
  }

  it('renders overlay with role="dialog" and aria-modal', async () => {
    renderGallery()
    await nextTick()

    const dialog = screen.getByRole('dialog')
    expect(dialog).toBeInTheDocument()
    expect(dialog).toHaveAttribute('aria-modal', 'true')
  })

  it('shows navigation buttons when multiple items', async () => {
    renderGallery()
    await nextTick()

    expect(screen.getByLabelText('Previous')).toBeInTheDocument()
    expect(screen.getByLabelText('Next')).toBeInTheDocument()
  })

  it('hides navigation buttons for single item', async () => {
    renderGallery({
      allGalleryItems: [mockGalleryItems[0]],
    })
    await nextTick()

    expect(screen.queryByLabelText('Previous')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Next')).not.toBeInTheDocument()
  })

  it('shows gallery when activeIndex changes from -1', async () => {
    const { rerender, container } = renderGallery({ activeIndex: -1 })

    /* oxlint-disable testing-library/no-container, testing-library/no-node-access */
    expect(container.querySelector('[data-mask]')).not.toBeInTheDocument()
    /* oxlint-enable testing-library/no-container, testing-library/no-node-access */

    await rerender({
      allGalleryItems: mockGalleryItems,
      activeIndex: 0,
    })
    await nextTick()

    /* oxlint-disable testing-library/no-container, testing-library/no-node-access */
    expect(container.querySelector('[data-mask]')).toBeInTheDocument()
    /* oxlint-enable testing-library/no-container, testing-library/no-node-access */
  })

  it('emits update:activeIndex with -1 when close button clicked', async () => {
    const { user, onUpdateActiveIndex } = renderGallery()
    await nextTick()

    await user.click(screen.getByLabelText('Close'))
    await nextTick()

    expect(onUpdateActiveIndex).toHaveBeenCalledWith(-1)
  })

  it('preloads the neighboring images but not neighboring videos', async () => {
    const requested: string[] = []
    vi.stubGlobal(
      'Image',
      class {
        decoding = ''
        set src(url: string) {
          requested.push(url)
        }
      },
    )

    renderGallery({
      allGalleryItems: [
        mockGalleryItems[0],
        {
          ...mockGalleryItems[1],
          filename: 'clip.mp4',
          mediaType: 'video',
          url: 'clip.mp4',
        },
        mockGalleryItems[2],
      ],
    })
    await nextTick()

    expect(requested).toContain('image3.jpg')
    expect(requested).not.toContain('clip.mp4')
  })

  it('keeps failed text media actionable until the viewer closes', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }))

    const { user } = renderGallery(
      {
        allGalleryItems: [
          {
            ...mockGalleryItems[0],
            filename: 'failed.txt',
            mediaType: 'text',
            url: '/api/view?filename=failed.txt',
          },
        ],
      },
      { ResultText: false },
    )

    expect(await screen.findByText('Text failed to load')).toBeInTheDocument()
    expect(fetch).toHaveBeenCalledWith('/api/view?filename=failed.txt')

    await user.click(screen.getByLabelText('Close'))

    expect(screen.queryByText('Text failed to load')).not.toBeInTheDocument()
  })

  it('steps from an image to the model slot and then to the next image', async () => {
    const user = userEvent.setup()
    const allGalleryItems: AugmentedResultItem[] = [
      mockGalleryItems[0],
      {
        ...mockGalleryItems[1],
        filename: 'robot.glb',
        mediaType: '3D',
        url: 'robot.glb',
      },
      mockGalleryItems[2],
    ]
    render(
      defineComponent({
        setup() {
          const activeIndex = ref(0)
          return () =>
            h(
              MediaLightbox,
              {
                allGalleryItems,
                activeIndex: activeIndex.value,
                'onUpdate:activeIndex': (index: number) =>
                  (activeIndex.value = index),
              },
              {
                model: ({ item }: { item: AugmentedResultItem }) =>
                  h('canvas', { role: 'img', 'aria-label': item.filename }),
              },
            )
        },
      }),
      { global: { plugins: [i18n] } },
    )

    expect(screen.getByRole('img', { name: 'image1.jpg' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.queryByRole('img', { name: 'robot.glb' })).toBeVisible()
    expect(
      screen.queryByRole('img', { name: 'image1.jpg' }),
    ).not.toBeInTheDocument()

    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('img', { name: 'image3.jpg' })).toBeVisible()
    expect(
      screen.queryByRole('img', { name: 'robot.glb' }),
    ).not.toBeInTheDocument()
  })

  describe('media routing', () => {
    const viewerStubs = {
      ComfyImage: mockComfyImage,
      ResultVideo: mockResultVideo,
      ResultAudio: mockResultAudio,
      ResultText: {
        name: 'ResultText',
        template:
          '<div class="mock-result-text" data-testid="result-text"></div>',
        props: resultProp,
      },
    }
    const viewerTestIds = [
      'comfy-image',
      'result-video',
      'result-audio',
      'result-text',
    ]

    it.for([
      {
        filename: 'output.png',
        mediaType: 'images',
        expectedTestId: 'comfy-image',
      },
      {
        filename: 'output.mp4',
        mediaType: 'video',
        expectedTestId: 'result-video',
      },
      {
        filename: 'output.mp3',
        mediaType: 'audio',
        expectedTestId: 'result-audio',
      },
      {
        filename: 'output.txt',
        mediaType: 'text',
        expectedTestId: 'result-text',
      },
    ])(
      'routes $mediaType assets to their dedicated viewer only',
      async ({ filename, mediaType, expectedTestId }) => {
        renderGallery(
          {
            allGalleryItems: [{ ...mockGalleryItems[0], filename, mediaType }],
          },
          viewerStubs,
        )
        await nextTick()

        expect(
          viewerTestIds.filter((testId) => screen.queryByTestId(testId)),
        ).toEqual([expectedTestId])
      },
    )

    it('unmounts the active media and restores focus to the opener when closed', async () => {
      const opener = document.createElement('button')
      document.body.appendChild(opener)
      opener.focus()
      const { user } = renderGallery(
        {
          allGalleryItems: [
            {
              ...mockGalleryItems[0],
              filename: 'output.mp4',
              mediaType: 'video',
            },
          ],
        },
        viewerStubs,
      )
      await nextTick()

      expect(screen.getByRole('dialog')).toHaveFocus()
      expect(screen.getByTestId('result-video')).toBeInTheDocument()

      await user.click(screen.getByLabelText('Close'))

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.queryByTestId('result-video')).not.toBeInTheDocument()
      expect(opener).toHaveFocus()
      opener.remove()
    })
  })

  /* oxlint-disable testing-library/prefer-user-event -- keyDown on dialog element for navigation, not text input */
  describe('keyboard navigation', () => {
    it('navigates to next item on ArrowRight', async () => {
      const { onUpdateActiveIndex } = renderGallery({ activeIndex: 0 })
      await nextTick()

      await fireEvent.keyDown(screen.getByRole('dialog'), {
        key: 'ArrowRight',
      })
      await nextTick()

      expect(onUpdateActiveIndex).toHaveBeenCalledWith(1)
    })

    it('navigates to previous item on ArrowLeft', async () => {
      const { onUpdateActiveIndex } = renderGallery({ activeIndex: 1 })
      await nextTick()

      await fireEvent.keyDown(screen.getByRole('dialog'), {
        key: 'ArrowLeft',
      })
      await nextTick()

      expect(onUpdateActiveIndex).toHaveBeenCalledWith(0)
    })

    it('wraps to last item on ArrowLeft from first', async () => {
      const { onUpdateActiveIndex } = renderGallery({ activeIndex: 0 })
      await nextTick()

      await fireEvent.keyDown(screen.getByRole('dialog'), {
        key: 'ArrowLeft',
      })
      await nextTick()

      expect(onUpdateActiveIndex).toHaveBeenCalledWith(2)
    })

    it('closes gallery on Escape', async () => {
      const { onUpdateActiveIndex } = renderGallery({ activeIndex: 0 })
      await nextTick()

      await fireEvent.keyDown(screen.getByRole('dialog'), {
        key: 'Escape',
      })
      await nextTick()

      expect(onUpdateActiveIndex).toHaveBeenCalledWith(-1)
    })
  })
  /* oxlint-enable testing-library/prefer-user-event */

  /* oxlint-disable testing-library/no-node-access -- element identity is the behavior under test: the browser only keeps a video's buffer if the same node survives navigation. The real Teleport must render (the test-utils teleport stub remounts its subtree and would defeat KeepAlive), so queries go through document.body. */
  describe('video retention across navigation', () => {
    const videoItem = (n: number): MockResultItem => ({
      filename: `v${n}.mp4`,
      subfolder: '',
      type: 'output',
      nodeId: `${n}`,
      mediaType: 'video',
      url: `http://assets.test/v${n}.mp4`,
      id: `v${n}`,
    })

    const renderTeleported = (
      items: MockResultItem[],
      extraProps: { autoplayVideo?: boolean } = {},
    ) => {
      const { rerender } = render(MediaLightbox, {
        global: { plugins: [i18n] },
        props: {
          allGalleryItems: items,
          activeIndex: 0,
          ...extraProps,
        },
      })
      const show = async (activeIndex: number) => {
        await rerender({
          allGalleryItems: items,
          activeIndex,
          ...extraProps,
        })
        await nextTick()
      }
      const video = () => document.body.querySelector('video')
      return { show, video }
    }

    it('keeps the same video element when leaving and returning', async () => {
      const { show, video } = renderTeleported([
        videoItem(1),
        mockGalleryItems[0],
      ])
      await nextTick()

      const first = video()
      expect(first).not.toBeNull()
      first!.dataset.probe = 'kept'

      await show(1)
      expect(video()).toBeNull()

      await show(0)
      const returned = video()
      expect(returned).toBe(first)
      expect(returned!.dataset.probe).toBe('kept')
    })

    it('mounts a distinct element and source for a different video', async () => {
      const { show, video } = renderTeleported([videoItem(1), videoItem(2)])
      await nextTick()
      const first = video()

      await show(1)
      const second = video()

      expect(second).not.toBe(first)
      expect(second!.querySelector('source')!.getAttribute('src')).toBe(
        'http://assets.test/v2.mp4',
      )
    })

    it('evicts the oldest video past the retention bound', async () => {
      const { show, video } = renderTeleported([
        videoItem(1),
        videoItem(2),
        videoItem(3),
        videoItem(4),
      ])
      await nextTick()
      const first = video()

      for (const index of [1, 2, 3]) await show(index)

      await show(0)
      expect(video()).not.toBe(first)
    })

    it('PM-1895 starts an opt-in video on open and again on return', async () => {
      const { show, video } = renderTeleported(
        [videoItem(1), mockGalleryItems[0]],
        { autoplayVideo: true },
      )
      await nextTick()

      const first = video()
      expect(first?.autoplay).toBe(true)
      expect(first?.paused).toBe(false)

      first?.pause()
      await show(1)
      await show(0)

      expect(video()?.paused).toBe(false)
    })

    it('leaves playback alone for callers that do not opt in', async () => {
      const { show, video } = renderTeleported([
        videoItem(1),
        mockGalleryItems[0],
      ])
      await nextTick()

      expect(video()?.autoplay).toBe(false)

      await show(1)
      await show(0)

      expect(video()?.paused).toBe(true)
    })

    it('drops retained videos when the lightbox closes', async () => {
      const { show, video } = renderTeleported([
        videoItem(1),
        mockGalleryItems[0],
      ])
      await nextTick()
      const first = video()

      await show(-1)
      await show(0)

      const reopened = video()
      expect(reopened).not.toBeNull()
      expect(reopened).not.toBe(first)
    })
  })
  /* oxlint-enable testing-library/no-node-access */
})
