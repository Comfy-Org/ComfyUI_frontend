import type { AssetItem } from '@comfyorg/assets-core/schema'
import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen, within } from '@testing-library/vue'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Component } from 'vue'
import { defineComponent, h } from 'vue'
import { createI18n } from 'vue-i18n'

import { i18n as appI18n } from '@/i18n'
import AssetDetailsModal from '@/platform/assets/components/details/AssetDetailsModal.vue'
import type { MoreAssetsStatus } from '@/platform/assets/composables/useAssetDetails'
import { useMediaAssetActions } from '@/platform/assets/composables/useMediaAssetActions'

vi.mock(import('@/platform/assets/composables/useMediaAssetActions'))

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: false,
  isDesktop: false,
  isNightly: false
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  escapeParameter: true,
  messages: {
    en: {
      sideToolbar: { labels: { generated: 'Generated', imported: 'Imported' } },
      g: { close: 'Close', imageFailedToLoad: 'Image failed to load' },
      mediaAsset: {
        actions: {
          moreOptions: 'More options',
          openWorkflow: 'Open as workflow in new tab'
        }
      },
      assetDetails: {
        assetDetails: 'Asset details',
        controls: 'Controls',
        createdOn: 'Created {date}',
        dateCreated: 'Date created',
        details: 'Details',
        duration: 'Duration',
        fileFacts: 'File facts',
        fps: '{fps} fps',
        frameRate: 'Frame rate',
        frames: 'Frames',
        kind: {
          audio: 'Audio',
          file: 'File',
          image: 'Image',
          model: '3D model',
          text: 'Text',
          video: 'Video'
        },
        openAsWorkflow: 'Open as workflow',
        savedIn: 'Saved in',
        filmstrip: 'Assets in this list',
        loadingMore: 'Loading more assets',
        loadMoreRetry: 'Could not load more assets. Try again',
        loadMoreLookFurther: 'Look for more assets',
        fit: 'Fit',
        zoom: 'Zoom',
        zoomLevel: 'Zoom: {level}'
      }
    }
  }
})

function asset(name: string, fields: Partial<AssetItem> = {}): AssetItem {
  return {
    id: name,
    name,
    tags: ['output'],
    preview_url: `/thumb/${name}`,
    created_at: '2026-01-01T12:00:00',
    updated_at: '2026-01-01T12:00:00',
    ...fields
  }
}

const image = asset('photo.png')
const video = asset('clip.mp4')
const audio = asset('voice.flac')
const text = asset('notes.txt')
const assets = [image, video, audio, text]

const viewerStub = (testId: string) => ({
  props: ['result'],
  template: `<div data-testid="${testId}">{{ result.filename }}</div>`
})

const previewStub = (testId: string) => ({
  props: ['src'],
  template: `<div data-testid="${testId}">{{ src }}</div>`
})

async function renderModal(
  open: AssetItem | undefined,
  list = assets,
  moreStatus?: MoreAssetsStatus,
  hdrPreview: Component = previewStub('hdr-preview'),
  i18nPlugin: typeof i18n | typeof appI18n = i18n
) {
  const onClose = vi.fn()
  const onStep = vi.fn()
  const onSelect = vi.fn()
  const onOpenControls = vi.fn()
  const onLoadMore = vi.fn()
  const { rerender } = render(AssetDetailsModal, {
    props: {
      asset: open,
      assets: list,
      index: open ? list.indexOf(open) : -1,
      moreStatus,
      onClose,
      onStep,
      onSelect,
      onOpenControls,
      onLoadMore
    },
    global: {
      plugins: [i18nPlugin],
      stubs: {
        ResultVideo: {
          props: ['result'],
          template: '<video data-testid="video-viewer" tabindex="0" />'
        },
        ResultAudio: viewerStub('audio-viewer'),
        ResultText: viewerStub('text-viewer'),
        AssetDetailsHdrPreview: hdrPreview,
        AssetDetails3dPreview: previewStub('model-preview')
      }
    }
  })
  // The dialog's portal mounts its content one tick after the dialog opens.
  if (open) await screen.findByRole('dialog')
  return { onClose, onStep, onSelect, onOpenControls, onLoadMore, rerender }
}

describe('AssetDetailsModal', () => {
  it('renders nothing while no asset is open', async () => {
    await renderModal(undefined)

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('names the dialog after the open asset', async () => {
    await renderModal(image)

    expect(screen.getByRole('dialog', { name: 'photo.png' })).toBeVisible()
  })

  it.for([
    { open: image, viewer: 'asset-details-image' },
    { open: video, viewer: 'video-viewer' },
    { open: audio, viewer: 'audio-viewer' },
    { open: text, viewer: 'text-viewer' }
  ])('shows $open.name in the $viewer', async ({ open, viewer }) => {
    await renderModal(open)

    expect(screen.getByTestId(viewer)).toBeVisible()
  })

  it('offers zoom for an image, starting at fit', async () => {
    await renderModal(image)

    expect(screen.getByRole('button', { name: 'Zoom: Fit' })).toBeVisible()
  })

  it('offers no zoom for other kinds of asset', async () => {
    await renderModal(video)

    expect(
      screen.queryByRole('button', { name: /^Zoom/ })
    ).not.toBeInTheDocument()
  })

  it('shows an image that reports no size without the zoom', async () => {
    await renderModal(image)

    await fireEvent.load(screen.getByTestId('asset-details-image'))

    expect(screen.getByTestId('asset-details-image')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: /^Zoom/ })
    ).not.toBeInTheDocument()
  })

  it('is a modal dialog, so the grid behind it leaves select-all alone', async () => {
    await renderModal(image)

    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true')
  })

  it('says so when the image fails to load, and drops the zoom', async () => {
    await renderModal(image)

    await fireEvent.error(screen.getByTestId('asset-details-image'))

    expect(screen.getByText('Image failed to load')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: /^Zoom/ })
    ).not.toBeInTheDocument()
  })

  it('steps with the arrow keys', async () => {
    const { onStep } = await renderModal(image)

    await userEvent.keyboard('{ArrowRight}{ArrowLeft}')

    expect(onStep.mock.calls).toEqual([[1], [-1]])
  })

  it('keeps stepping after a step leaves the focus outside the dialog', async () => {
    const { onStep, rerender } = await renderModal(image)
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveFocus()
    dialog.blur()
    expect(document.body).toHaveFocus()

    await rerender({ asset: video, index: assets.indexOf(video) })
    await userEvent.keyboard('{ArrowRight}')

    expect(onStep).toHaveBeenCalledWith(1)
  })

  it('keeps every arrow key from listeners outside the dialog', async () => {
    const onBodyKeydown = vi.fn()
    document.body.addEventListener('keydown', onBodyKeydown)
    onTestFinished(() =>
      document.body.removeEventListener('keydown', onBodyKeydown)
    )
    await renderModal(video)

    await userEvent.keyboard('{ArrowRight}{ArrowUp}{ArrowDown}')
    screen.getByTestId('video-viewer').focus()
    await userEvent.keyboard('{ArrowLeft}')

    expect(onBodyKeydown).not.toHaveBeenCalled()
  })

  it('starts the image over when the open asset gets another file', async () => {
    const { rerender } = await renderModal(image)
    await fireEvent.error(screen.getByTestId('asset-details-image'))

    await rerender({ asset: { ...image, preview_url: '/thumb/other.png' } })

    expect(screen.getByTestId('asset-details-image')).toBeVisible()
  })

  it('leaves arrow keys held with a modifier alone', async () => {
    const { onStep } = await renderModal(image)

    await userEvent.keyboard(
      '{Alt>}{ArrowLeft}{/Alt}{Meta>}{ArrowRight}{/Meta}{Shift>}{ArrowRight}{/Shift}'
    )

    expect(onStep).not.toHaveBeenCalled()
  })

  it('leaves the arrow keys to a focused video, which seeks with them', async () => {
    const { onStep } = await renderModal(video)

    screen.getByTestId('video-viewer').focus()
    await userEvent.keyboard('{ArrowRight}')

    expect(onStep).not.toHaveBeenCalled()
  })

  it('closes on Escape and on the close button', async () => {
    const { onClose } = await renderModal(image)

    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))

    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('opens the asset picked in the filmstrip and marks the open one', async () => {
    const { onSelect } = await renderModal(image)
    const filmstrip = within(
      screen.getByRole('list', { name: 'Assets in this list' })
    )

    expect(
      filmstrip.getByRole('button', { name: 'photo.png' })
    ).toHaveAttribute('aria-current', 'true')
    await userEvent.click(filmstrip.getByRole('button', { name: 'voice.flac' }))

    expect(onSelect).toHaveBeenCalledWith(audio)
  })

  it('ends the filmstrip with a loading mark while more assets are on their way', async () => {
    await renderModal(image, assets, 'loading')
    const filmstrip = within(
      screen.getByRole('list', { name: 'Assets in this list' })
    )

    expect(
      filmstrip.getByRole('status', { name: 'Loading more assets' })
    ).toBeVisible()
  })

  it.for([
    {
      moreStatus: 'failed' as const,
      label: 'Could not load more assets. Try again'
    },
    { moreStatus: 'paused' as const, label: 'Look for more assets' }
  ])(
    'ends the filmstrip with "$label" once loading has $moreStatus',
    async ({ moreStatus, label }) => {
      const { onLoadMore } = await renderModal(image, assets, moreStatus)

      await userEvent.click(screen.getByRole('button', { name: label }))

      expect(onLoadMore).toHaveBeenCalledOnce()
    }
  )

  function filmstripThumb(name: string) {
    return within(
      screen.getByRole('list', { name: 'Assets in this list' })
    ).getByRole('button', { name })
  }

  it('shows a frame of each video in the filmstrip', async () => {
    await renderModal(image)

    const frame = within(filmstripThumb('clip.mp4')).getByTestId(
      'asset-details-thumb-video'
    )

    expect(frame).toHaveAttribute('src', '/thumb/clip.mp4#t=0.1')
    expect(frame).toHaveAttribute('preload', 'metadata')
    expect(frame).toHaveProperty('muted', true)
  })

  it.for([
    { name: 'voice.flac', kind: 'audio' },
    { name: 'notes.txt', kind: 'doc' }
  ])('draws $name as a $kind tile in the filmstrip', async ({ name, kind }) => {
    await renderModal(image)

    expect(
      within(filmstripThumb(name)).getByTestId('asset-file-tile')
    ).toHaveAttribute('data-kind', kind)
  })

  it('draws a tile in the filmstrip for a thumbnail that fails to load', async () => {
    const sky = asset('sky.exr')
    await renderModal(image, [image, sky])
    const thumb = within(filmstripThumb('sky.exr'))

    await fireEvent.error(thumb.getByTestId('asset-details-thumb-image'))

    expect(thumb.queryByTestId('asset-details-thumb-image')).toBeNull()
    expect(thumb.getByTestId('asset-file-tile')).toHaveAttribute(
      'data-kind',
      'image'
    )
  })

  it('draws a large tile with the extension for a file no viewer shows', async () => {
    const weights = asset('weights.safetensors')
    await renderModal(weights, [weights])

    const viewer = within(screen.getByTestId('asset-details-viewer'))

    expect(viewer.getByTestId('asset-file-tile')).toHaveTextContent(
      '.safetensors'
    )
  })

  it('ends the filmstrip with the last asset when nothing is loading', async () => {
    await renderModal(image)

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it.for([
    { name: 'sky.exr', preview: 'hdr-preview' },
    { name: 'model.glb', preview: 'model-preview' }
  ])(
    'previews $name and opens its viewer from Controls',
    async ({ name, preview }) => {
      const open = asset(name)
      const { onOpenControls } = await renderModal(open, [image, open])

      expect(await screen.findByTestId(preview)).toHaveTextContent(name)

      await userEvent.click(screen.getByRole('button', { name: 'Controls' }))

      expect(onOpenControls).toHaveBeenCalledWith(open)
    }
  )

  it('zooms an HDR image from the menu and the keyboard', async () => {
    const fit = vi.fn()
    const zoomTo = vi.fn()
    const onKey = vi.fn(() => true)
    const hdrPreview = defineComponent({
      setup(_, { expose }) {
        expose({
          zoomAvailable: true,
          zoomReady: true,
          scale: 1.37,
          fit,
          zoomTo,
          onKey
        })
        return () => h('div')
      }
    })
    const open = asset('sky.exr')
    await renderModal(open, [open], undefined, hdrPreview)

    await userEvent.click(
      await screen.findByRole('button', { name: 'Zoom: 137%' })
    )
    await userEvent.click(screen.getByRole('menuitemradio', { name: '200%' }))
    expect(zoomTo).toHaveBeenCalledWith(2)

    await userEvent.click(screen.getByRole('button', { name: 'Zoom: 137%' }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Fit' }))
    expect(fit).toHaveBeenCalledOnce()

    await userEvent.keyboard('+')
    expect(onKey).toHaveBeenCalledWith('+')
  })

  it('offers no Controls for an image', async () => {
    await renderModal(image)

    expect(
      screen.queryByRole('button', { name: 'Controls' })
    ).not.toBeInTheDocument()
  })

  describe('open as workflow', () => {
    const { openWorkflow } = useMediaAssetActions()

    it('closes once the workflow opens', async () => {
      vi.mocked(openWorkflow).mockResolvedValue(true)
      const { onClose } = await renderModal(image)

      await userEvent.click(
        screen.getByRole('button', { name: 'Open as workflow' })
      )

      expect(openWorkflow).toHaveBeenCalledWith(image)
      await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    })

    it('opens the workflow once when the menu asks while the button is pending', async () => {
      let finish: (opened: boolean) => void = () => {}
      vi.mocked(openWorkflow).mockClear()
      vi.mocked(openWorkflow).mockReturnValue(
        new Promise((resolve) => (finish = resolve))
      )
      const { onClose } = await renderModal(image)

      await userEvent.click(
        screen.getByRole('button', { name: 'Open as workflow' })
      )
      await userEvent.click(
        screen.getByRole('button', { name: 'More options' })
      )
      await userEvent.click(
        screen.getByRole('menuitem', { name: 'Open as workflow in new tab' })
      )
      finish(true)

      await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce())
      expect(openWorkflow).toHaveBeenCalledOnce()
    })

    it('stays open when the user stepped to another asset before the workflow opened', async () => {
      let finish: (opened: boolean) => void = () => {}
      vi.mocked(openWorkflow).mockClear()
      vi.mocked(openWorkflow).mockReturnValue(
        new Promise((resolve) => (finish = resolve))
      )
      const { onClose, rerender } = await renderModal(image)

      await userEvent.click(
        screen.getByRole('button', { name: 'Open as workflow' })
      )
      await rerender({ asset: video, index: 1 })
      finish(true)

      await vi.waitFor(() =>
        expect(
          screen.getByRole('button', { name: 'Open as workflow' })
        ).toBeEnabled()
      )
      expect(onClose).not.toHaveBeenCalled()
    })

    it('closes once the menu opens the workflow', async () => {
      vi.mocked(openWorkflow).mockResolvedValue(true)
      const { onClose } = await renderModal(image)

      await userEvent.click(
        screen.getByRole('button', { name: 'More options' })
      )
      await userEvent.click(
        screen.getByRole('menuitem', { name: 'Open as workflow in new tab' })
      )

      await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    })

    it('stays open when the workflow cannot be opened', async () => {
      vi.mocked(openWorkflow).mockResolvedValue(false)
      const { onClose } = await renderModal(image)

      await userEvent.click(
        screen.getByRole('button', { name: 'Open as workflow' })
      )

      await vi.waitFor(() => expect(openWorkflow).toHaveBeenCalled())
      expect(onClose).not.toHaveBeenCalled()
    })

    it('is not offered for an import that cannot carry a workflow', async () => {
      const open = asset('photo.jpg', { tags: ['input'] })
      await renderModal(open, [open])

      expect(
        screen.queryByRole('button', { name: 'Open as workflow' })
      ).not.toBeInTheDocument()
    })
  })

  describe('info panel', () => {
    function info() {
      return within(screen.getByTestId('asset-details-info'))
    }

    function facts() {
      return within(info().getByRole('list', { name: 'File facts' }))
        .getAllByRole('listitem')
        .map((fact) => fact.textContent.trim())
    }

    function rows() {
      const terms = info().queryAllByRole('term')
      const values = info().queryAllByRole('definition')
      return terms.map((term, i) => [term.textContent, values[i].textContent])
    }

    function utcNoon(second?: '2-digit') {
      return new Intl.DateTimeFormat('en', {
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        second
      }).format(Date.UTC(2026, 0, 1, 12))
    }

    it('shows the kind, when it was made and the file facts', async () => {
      const open = asset('photo.png', {
        size: 2048,
        metadata: { width: 1024, height: 768 }
      })
      await renderModal(open, [open])

      expect(
        info().getByText(`Image · Created ${utcNoon('2-digit')}`)
      ).toBeVisible()
      expect(facts()).toEqual(['PNG', '1024 × 768', '2 KB'])
      expect(rows()).toEqual([['Date created', utcNoon()]])
    })

    it('shows the creation date unescaped with the app i18n settings', async () => {
      const open = asset('photo.png')
      await renderModal(open, [open], undefined, undefined, appI18n)

      expect(
        info().getByText(`Image · Created ${utcNoon('2-digit')}`)
      ).toBeVisible()
    })

    it('reads the size from the loaded image when the record has none', async () => {
      const open = asset('photo.png')
      await renderModal(open, [open])
      const picture = screen.getByTestId('asset-details-image')
      Object.defineProperties(picture, {
        naturalWidth: { value: 640 },
        naturalHeight: { value: 480 }
      })

      await fireEvent.load(picture)

      expect(facts()).toEqual(['PNG', '640 × 480'])
    })

    it('shows duration, frame rate and frame count for a video', async () => {
      const open = asset('clip.mp4', {
        metadata: { duration: 63, fps: 23.976, frame_count: 1510 }
      })
      await renderModal(open, [open])

      expect(rows().slice(1)).toEqual([
        ['Duration', '1:03'],
        ['Frame rate', '23.98 fps'],
        ['Frames', '1,510']
      ])
    })

    it('shows hours for a long video', async () => {
      const open = asset('film.mp4', { metadata: { duration: 4503.6 } })
      await renderModal(open, [open])

      expect(rows().slice(1)).toEqual([['Duration', '1:15:04']])
    })

    it('reads the file type after the last folder of a nested name', async () => {
      const open = asset('renders.v2/final', { size: 0 })
      await renderModal(open, [open])

      expect(info().queryByRole('list', { name: 'File facts' })).toBeNull()
    })

    it('leaves out what the asset does not have', async () => {
      const open = asset('voice.flac', { size: 0 })
      await renderModal(open, [open])

      expect(facts()).toEqual(['FLAC'])
      expect(rows()).toHaveLength(1)
    })

    it('starts the next asset at the top of the details', async () => {
      const first = asset('a.png')
      const second = asset('b.png')
      const { rerender } = await renderModal(first, [first, second])
      const details = info().getByRole('group', { name: 'Details' })
      details.scrollTop = 120

      await rerender({ asset: second, index: 1 })

      expect(details.scrollTop).toBe(0)
    })

    it.for([
      {
        name: 'generated into the output root',
        fields: { preview_url: '/view?filename=a.png' },
        folder: 'output',
        source: 'Generated'
      },
      {
        name: 'generated into a subfolder',
        fields: { preview_url: '/view?filename=a.png&subfolder=portraits' },
        folder: 'output/portraits',
        source: 'Generated'
      },
      {
        name: 'imported',
        fields: { tags: ['input'] },
        folder: 'input',
        source: 'Imported'
      },
      {
        name: 'imported into a folder known only from its loader path',
        fields: { tags: ['input'], loader_path: 'portraits/a.png' },
        folder: 'input/portraits',
        source: 'Imported'
      },
      {
        name: 'stored by hash in a nested folder',
        fields: {
          hash: 'blake3:abc',
          loader_path: 'renders/day-2/a.png',
          preview_url: '/api/assets/a/content'
        },
        folder: 'output/renders/day-2',
        source: 'Generated'
      },
      {
        name: 'generated as a temporary preview',
        fields: { preview_url: '/view?filename=a.png&type=temp' },
        folder: 'temp',
        source: 'Generated'
      },
      {
        name: 'generated as a temporary preview tagged by the assets API',
        fields: { tags: ['output', 'temp'] },
        folder: 'temp',
        source: 'Generated'
      },
      {
        name: 'imported, even when it also carries a temp tag',
        fields: { tags: ['input', 'temp'] },
        folder: 'input',
        source: 'Imported'
      },
      {
        name: 'imported, even when its preview is served from temp',
        fields: {
          tags: ['input'],
          preview_url: '/view?filename=a.png&type=temp'
        },
        folder: 'input',
        source: 'Imported'
      }
    ])(
      'says where an asset $name is saved',
      async ({ fields, folder, source }) => {
        const open = asset('a.png', fields)
        await renderModal(open, [open])
        const region = info().getByRole('region', { name: 'Saved in' })
        const savedIn = within(region)

        expect(savedIn.getByText(folder)).toBeVisible()
        expect(savedIn.getByText(source)).toBeVisible()
        expect(region).toHaveTextContent(
          new RegExp(`Saved in\\s*${folder}\\s*·\\s*${source}$`)
        )
      }
    )
  })
})
