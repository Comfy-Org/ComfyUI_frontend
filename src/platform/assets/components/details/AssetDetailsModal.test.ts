import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { AssetLineageResponse, LineageInput } from '@comfyorg/ingest-types'
import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen, within } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Component } from 'vue'
import { defineComponent, h, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import AssetDetailsModal from '@/platform/assets/components/details/AssetDetailsModal.vue'
import type { MoreAssetsStatus } from '@/platform/assets/composables/useAssetDetails'
import { useMediaAssetActions } from '@/platform/assets/composables/useMediaAssetActions'
import {
  ingestApiClient,
  setIngestApiAuth,
} from '@/platform/remote/ingest/ingestApi'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/composables/useFeatureFlags'))

setIngestApiAuth({
  getWorkspaceAuthHeader: async () => ({ Authorization: 'Bearer token' }),
  getFirebaseAuthHeader: async () => ({ Authorization: 'Bearer firebase' }),
  attachRetryInterceptor: () => {},
})

const runWithoutCapture: AssetLineageResponse = {
  asset: {
    id: 'asset',
    hash: null,
    edit: null,
    sources: null,
    sources_truncated: false,
  },
  job: {
    id: 'job',
    status: 'completed',
    create_time: '2026-12-12T15:41:00Z',
    run_by: null,
  },
  capture: null,
  inputs: [],
  inputs_recorded: true,
  inputs_complete: true,
  stored_graph: 'intact',
}

function lineageInput(fields: Partial<LineageInput>): LineageInput {
  return {
    asset_id: null,
    digest: null,
    groups: [],
    item_index: 0,
    match: null,
    node_id: '1',
    reason: null,
    slot: 'image',
    slot_ref: null,
    state: 'ok',
    truncated: false,
    via: null,
    ...fields,
  }
}

vi.mock(import('@/platform/assets/composables/useMediaAssetActions'))

const distribution = vi.hoisted(() => ({ isCloud: false }))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
  isDesktop: false,
  isNightly: false,
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  escapeParameter: true,
  messages: { en: enMessages },
})

function asset(name: string, fields: Partial<AssetItem> = {}): AssetItem {
  return {
    id: name,
    name,
    tags: ['output'],
    preview_url: `/thumb/${name}`,
    created_at: '2026-01-01T12:00:00',
    updated_at: '2026-01-01T12:00:00',
    ...fields,
  }
}

const image = asset('photo.png')
const video = asset('clip.mp4')
const audio = asset('voice.flac')
const text = asset('notes.txt')
const assets = [image, video, audio, text]

const viewerStub = (testId: string) => ({
  props: ['result'],
  template: `<div data-testid="${testId}">{{ result.filename }}</div>`,
})

const previewStub = (testId: string) => ({
  props: ['src'],
  template: `<div data-testid="${testId}">{{ src }}</div>`,
})

async function renderModal(
  open: AssetItem | undefined,
  list = assets,
  moreStatus?: MoreAssetsStatus,
  hdrPreview: Component = previewStub('hdr-preview'),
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
      onLoadMore,
    },
    global: {
      plugins: [i18n],
      stubs: {
        ResultVideo: {
          props: ['result'],
          template: '<video data-testid="video-viewer" tabindex="0" />',
        },
        ResultAudio: viewerStub('audio-viewer'),
        ResultText: viewerStub('text-viewer'),
        AssetDetailsHdrPreview: hdrPreview,
        AssetDetails3dPreview: previewStub('model-preview'),
      },
    },
  })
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
    { open: text, viewer: 'text-viewer' },
  ])('shows $open.name in the $viewer', async ({ open, viewer }) => {
    await renderModal(open)

    expect(screen.getByTestId(viewer)).toBeVisible()
  })

  it('shows local JPEG XL through the image viewer and filmstrip', async () => {
    const jxl = asset('photo.JXL', { loader_path: 'folder/photo.JXL' })
    await renderModal(jxl, [jxl, image])

    const preview =
      '/api/view?filename=photo.JXL&type=output&subfolder=folder&preview=webp&prefer_original=jxl'
    const viewer = screen.getByTestId('asset-details-image')
    expect(viewer).toHaveAttribute('src', expect.stringContaining(preview))
    expect(
      within(screen.getByRole('button', { name: 'photo.JXL' })).getByTestId(
        'asset-details-thumb-image',
      ),
    ).toHaveAttribute('src', expect.stringContaining(preview))

    await fireEvent.error(viewer)
    const original = screen.getByTestId('asset-details-image')
    expect(original).toHaveAttribute('src', '/thumb/photo.JXL')
    await fireEvent.error(original)
    expect(screen.getByText('Image failed to load')).toBeVisible()
  })

  it('tries a distinct filmstrip preview after both conversion and thumbnail fail', async () => {
    const jxl = asset('photo.JXL', {
      loader_path: 'folder/photo.JXL',
      thumbnail_url: '/thumb/first.png',
      preview_url: '/preview/second.png',
    })
    await renderModal(image, [image, jxl])
    const thumb = within(screen.getByRole('button', { name: jxl.name }))
    const current = () => thumb.getByTestId('asset-details-thumb-image')
    expect(current()).toHaveAttribute(
      'src',
      expect.stringContaining('prefer_original=jxl'),
    )
    await fireEvent.error(current())
    expect(current()).toHaveAttribute('src', '/thumb/first.png')
    await fireEvent.error(current())
    expect(current()).toHaveAttribute('src', '/preview/second.png')
    await fireEvent.error(current())
    expect(thumb.getByTestId('asset-file-tile')).toBeVisible()
  })

  it('does not retry the same failed filmstrip URL or blacklist a changed thumbnail', async () => {
    const jxl = asset('photo.JXL', {
      loader_path: 'folder/photo.JXL',
      preview_url: undefined,
      thumbnail_url: undefined,
    })
    const { rerender } = await renderModal(image, [image, jxl])
    const thumb = within(screen.getByRole('button', { name: jxl.name }))
    const conversion = thumb.getByTestId('asset-details-thumb-image')
    const sameUrl = new URL(conversion.getAttribute('src') ?? '', location.href)
      .href
    await rerender({ assets: [image, { ...jxl, thumbnail_url: sameUrl }] })
    await fireEvent.error(conversion)
    expect(thumb.getByTestId('asset-file-tile')).toBeVisible()
    await rerender({
      assets: [image, { ...jxl, thumbnail_url: '/thumb/new.png' }],
    })
    const replacement = thumb.getByTestId('asset-details-thumb-image')
    expect(replacement).toHaveAttribute('src', '/thumb/new.png')
    await fireEvent.error(conversion)
    expect(replacement).toBeVisible()
  })

  it('offers zoom for an image, starting at fit', async () => {
    await renderModal(image)

    expect(screen.getByRole('button', { name: 'Zoom: Fit' })).toBeVisible()
  })

  it('offers no zoom for other kinds of asset', async () => {
    await renderModal(video)

    expect(
      screen.queryByRole('button', { name: /^Zoom/ }),
    ).not.toBeInTheDocument()
  })

  it('shows an image that reports no size without the zoom', async () => {
    await renderModal(image)

    await fireEvent.load(screen.getByTestId('asset-details-image'))

    expect(screen.getByTestId('asset-details-image')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: /^Zoom/ }),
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
      screen.queryByRole('button', { name: /^Zoom/ }),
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
      document.body.removeEventListener('keydown', onBodyKeydown),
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
      '{Alt>}{ArrowLeft}{/Alt}{Meta>}{ArrowRight}{/Meta}{Shift>}{ArrowRight}{/Shift}',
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
      screen.getByRole('list', { name: 'Assets in this list' }),
    )

    expect(
      filmstrip.getByRole('button', { name: 'photo.png' }),
    ).toHaveAttribute('aria-current', 'true')
    await userEvent.click(filmstrip.getByRole('button', { name: 'voice.flac' }))

    expect(onSelect).toHaveBeenCalledWith(audio)
  })

  it('ends the filmstrip with a loading mark while more assets are on their way', async () => {
    await renderModal(image, assets, 'loading')
    const filmstrip = within(
      screen.getByRole('list', { name: 'Assets in this list' }),
    )

    expect(
      filmstrip.getByRole('status', { name: 'Loading more assets' }),
    ).toBeVisible()
  })

  it.for([
    {
      moreStatus: 'failed',
      label: 'Could not load more assets. Try again',
    },
    { moreStatus: 'paused', label: 'Look for more assets' },
  ] as const)(
    'ends the filmstrip with "$label" once loading has $moreStatus',
    async ({ moreStatus, label }) => {
      const { onLoadMore } = await renderModal(image, assets, moreStatus)

      await userEvent.click(screen.getByRole('button', { name: label }))

      expect(onLoadMore).toHaveBeenCalledOnce()
    },
  )

  function filmstripThumb(name: string) {
    return within(
      screen.getByRole('list', { name: 'Assets in this list' }),
    ).getByRole('button', { name })
  }

  it.for([
    { name: 'voice.flac', kind: 'audio' },
    { name: 'notes.txt', kind: 'doc' },
  ])('draws $name as a $kind tile in the filmstrip', async ({ name, kind }) => {
    await renderModal(image)

    expect(
      within(filmstripThumb(name)).getByTestId('asset-file-tile'),
    ).toHaveAttribute('data-kind', kind)
  })

  function watchNearView() {
    const watched = new Set<Element>()
    let report: IntersectionObserverCallback = () => {}
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          report = callback
        }
        observe(target: Element) {
          watched.add(target)
        }
        unobserve(target: Element) {
          watched.delete(target)
        }
        disconnect() {
          watched.clear()
        }
      },
    )
    function itemOf(name: string) {
      return within(screen.getByRole('list', { name: 'Assets in this list' }))
        .getAllByRole('listitem')
        .find((item) => within(item).queryByRole('button', { name }))
    }
    function thumbOf(name: string) {
      const target = itemOf(name)
      expect(watched).toContain(target)
      return target
    }
    function move(names: string[], isIntersecting: boolean) {
      report(
        names.map((name) =>
          fromPartial<IntersectionObserverEntry>({
            target: thumbOf(name),
            isIntersecting,
          }),
        ),
        fromPartial<IntersectionObserver>({}),
      )
    }
    return {
      isWatched: (name: string) => watched.has(itemOf(name)!),
      bringIntoView: (...names: string[]) => move(names, true),
      scrollAway: (...names: string[]) => move(names, false),
    }
  }

  function videoFrame(name: string) {
    return within(filmstripThumb(name)).queryByTestId(
      'asset-details-thumb-video',
    )
  }

  function loadingMark(name: string) {
    return within(filmstripThumb(name)).queryByTestId(
      'asset-details-thumb-loading',
    )
  }

  it('keeps the tile, without asking for the file, for a video that is out of view', async () => {
    watchNearView()
    await renderModal(image)

    expect(videoFrame('clip.mp4')).toBeNull()
    expect(
      within(filmstripThumb('clip.mp4')).getByTestId('asset-file-tile'),
    ).toHaveAttribute('data-kind', 'video')
  })

  it('asks for a frame of a video once it comes into view, and spins until it is ready', async () => {
    const { bringIntoView } = watchNearView()
    await renderModal(image)

    bringIntoView('clip.mp4')
    const frame = await within(filmstripThumb('clip.mp4')).findByTestId(
      'asset-details-thumb-video',
    )

    expect(frame).toHaveAttribute('src', '/thumb/clip.mp4#t=0.1')
    expect(frame).toHaveAttribute('preload', 'metadata')
    expect(frame).toHaveProperty('muted', true)
    expect(loadingMark('clip.mp4')).not.toBeNull()

    await fireEvent.loadedMetadata(frame)

    expect(loadingMark('clip.mp4')).not.toBeNull()

    await fireEvent.loadedData(frame)

    expect(loadingMark('clip.mp4')).toBeNull()
    expect(videoFrame('clip.mp4')).not.toBeNull()
  })

  it('waits for a video that left the list and came back to come into view again', async () => {
    const { bringIntoView } = watchNearView()
    const { rerender } = await renderModal(image)
    bringIntoView('clip.mp4')
    await fireEvent.loadedData(
      await within(filmstripThumb('clip.mp4')).findByTestId(
        'asset-details-thumb-video',
      ),
    )

    await rerender({ assets: [image] })
    await rerender({ assets })

    expect(videoFrame('clip.mp4')).toBeNull()

    bringIntoView('clip.mp4')

    expect(
      await within(filmstripThumb('clip.mp4')).findByTestId(
        'asset-details-thumb-video',
      ),
    ).toBeInTheDocument()
    expect(loadingMark('clip.mp4')).not.toBeNull()
  })

  function videoTile(name: string) {
    return within(filmstripThumb(name)).queryByTestId('asset-file-tile')
  }

  it('goes back to the tile for good, and stops watching, when a video fails to load', async () => {
    const { bringIntoView, isWatched } = watchNearView()
    await renderModal(image)
    bringIntoView('clip.mp4')

    await fireEvent.error(
      await within(filmstripThumb('clip.mp4')).findByTestId(
        'asset-details-thumb-video',
      ),
    )
    await nextTick()

    expect(isWatched('clip.mp4')).toBe(false)
    expect(videoFrame('clip.mp4')).toBeNull()
    expect(loadingMark('clip.mp4')).toBeNull()
    expect(videoTile('clip.mp4')).toHaveAttribute('data-kind', 'video')
  })

  it('keeps the frame of a video that reports an error after it was shown', async () => {
    const { bringIntoView } = watchNearView()
    await renderModal(image)
    bringIntoView('clip.mp4')
    const frame = await within(filmstripThumb('clip.mp4')).findByTestId(
      'asset-details-thumb-video',
    )
    await fireEvent.loadedData(frame)

    await fireEvent.error(frame)
    await nextTick()

    expect(videoFrame('clip.mp4')).not.toBeNull()
    expect(videoTile('clip.mp4')).toBeNull()
  })

  it('draws a picture thumbnail of a video as a picture, without loading the video', async () => {
    watchNearView()
    const withPoster = asset('poster.mp4', {
      thumbnail_url: '/thumb/poster.webp',
    })
    await renderModal(image, [image, withPoster])

    expect(videoFrame('poster.mp4')).toBeNull()
    expect(
      within(filmstripThumb('poster.mp4')).getByTestId(
        'asset-details-thumb-image',
      ),
    ).toHaveAttribute('src', '/thumb/poster.webp')
  })

  it('draws a tile for a video whose thumbnail address cannot be read, and still draws the others', async () => {
    const { bringIntoView } = watchNearView()
    const broken = asset('broken.mp4', { thumbnail_url: 'https://' })
    await renderModal(image, [image, broken, video])

    bringIntoView('clip.mp4')

    expect(videoTile('broken.mp4')).toHaveAttribute('data-kind', 'video')
    expect(
      await within(filmstripThumb('clip.mp4')).findByTestId(
        'asset-details-thumb-video',
      ),
    ).toBeInTheDocument()
  })

  it('waits for view again when a loaded video gains and then loses a picture thumbnail', async () => {
    const { bringIntoView } = watchNearView()
    const { rerender } = await renderModal(image)
    bringIntoView('clip.mp4')
    await within(filmstripThumb('clip.mp4')).findByTestId(
      'asset-details-thumb-video',
    )

    await rerender({
      assets: [image, { ...video, thumbnail_url: '/thumb/clip.webp' }],
    })
    await rerender({ assets: [image, video] })

    expect(videoFrame('clip.mp4')).toBeNull()
    expect(videoTile('clip.mp4')).toHaveAttribute('data-kind', 'video')
  })

  async function loadingVideo() {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const view = watchNearView()
    await renderModal(image)
    view.bringIntoView('clip.mp4')
    const frame = await within(filmstripThumb('clip.mp4')).findByTestId(
      'asset-details-thumb-video',
    )
    await fireEvent.loadStart(frame)
    return { ...view, frame }
  }

  it.for([
    { state: 'nothing', readyState: 0 },
    { state: 'only its metadata', readyState: 1 },
  ])(
    'goes back to the tile for a video that has $state after 8 seconds without progress',
    async ({ readyState }) => {
      const { frame } = await loadingVideo()
      Object.defineProperty(frame, 'readyState', { value: readyState })

      await vi.advanceTimersByTimeAsync(8000)

      expect(videoFrame('clip.mp4')).toBeNull()
      expect(videoTile('clip.mp4')).toHaveAttribute('data-kind', 'video')
    },
  )

  it('shows a video that has its frame but never reported it', async () => {
    const { frame } = await loadingVideo()
    Object.defineProperty(frame, 'readyState', { value: 2 })

    await vi.advanceTimersByTimeAsync(8000)

    expect(videoFrame('clip.mp4')).not.toBeNull()
    expect(loadingMark('clip.mp4')).toBeNull()
  })

  it('keeps waiting for a video that is slow but still making progress', async () => {
    const { frame } = await loadingVideo()

    await vi.advanceTimersByTimeAsync(6000)
    await fireEvent.progress(frame)
    await vi.advanceTimersByTimeAsync(6000)

    expect(videoFrame('clip.mp4')).not.toBeNull()
    expect(loadingMark('clip.mp4')).not.toBeNull()
  })

  it('tries a stalled video again when it comes back into view', async () => {
    const { bringIntoView, scrollAway } = await loadingVideo()
    await vi.advanceTimersByTimeAsync(8000)

    scrollAway('clip.mp4')
    bringIntoView('clip.mp4')

    expect(
      await within(filmstripThumb('clip.mp4')).findByTestId(
        'asset-details-thumb-video',
      ),
    ).toBeInTheDocument()
  })

  it('stops treating an asset as a video once it is renamed to a picture', async () => {
    const { bringIntoView } = watchNearView()
    const { rerender } = await renderModal(image)
    bringIntoView('clip.mp4')
    await within(filmstripThumb('clip.mp4')).findByTestId(
      'asset-details-thumb-video',
    )

    await rerender({
      assets: [image, { ...video, name: 'still.png' }, audio, text],
    })

    expect(
      await within(filmstripThumb('still.png')).findByTestId(
        'asset-details-thumb-image',
      ),
    ).toHaveAttribute('src', '/thumb/clip.mp4')
  })

  it('unloads and releases the videos seen longest ago once many have scrolled past', async () => {
    const { bringIntoView, scrollAway } = watchNearView()
    const names = Array.from({ length: 50 }, (_, at) => `clip-${at}.mp4`)
    await renderModal(image, [image, ...names.map((name) => asset(name))])

    bringIntoView(names[0])
    const first = await within(filmstripThumb('clip-0.mp4')).findByTestId(
      'asset-details-thumb-video',
    )
    bringIntoView(...names.slice(1))
    scrollAway(...names.slice(0, 40))
    await within(filmstripThumb('clip-49.mp4')).findByTestId(
      'asset-details-thumb-video',
    )

    expect(first).not.toHaveAttribute('src')
    expect(videoFrame('clip-0.mp4')).toBeNull()
    expect(videoFrame('clip-1.mp4')).toBeNull()
    expect(videoFrame('clip-2.mp4')).not.toBeNull()
    expect(videoFrame('clip-49.mp4')).not.toBeNull()
  })

  it('loads an unloaded video again when it comes back into view', async () => {
    const { bringIntoView, scrollAway } = watchNearView()
    const names = Array.from({ length: 50 }, (_, at) => `clip-${at}.mp4`)
    await renderModal(image, [image, ...names.map((name) => asset(name))])
    bringIntoView(...names)
    scrollAway(...names)

    bringIntoView('clip-0.mp4')

    expect(
      await within(filmstripThumb('clip-0.mp4')).findByTestId(
        'asset-details-thumb-video',
      ),
    ).toBeInTheDocument()
  })

  it('asks for the videos of a page that loads later once they come into view', async () => {
    const { bringIntoView } = watchNearView()
    const later = asset('later.mp4')
    const { rerender } = await renderModal(image)

    await rerender({ assets: [...assets, later] })
    bringIntoView('later.mp4')

    expect(
      await within(filmstripThumb('later.mp4')).findByTestId(
        'asset-details-thumb-video',
      ),
    ).toHaveAttribute('src', '/thumb/later.mp4#t=0.1')
  })

  it('draws a tile in the filmstrip for a thumbnail that fails to load', async () => {
    const sky = asset('sky.exr')
    await renderModal(image, [image, sky])
    const thumb = within(filmstripThumb('sky.exr'))

    await fireEvent.error(thumb.getByTestId('asset-details-thumb-image'))

    expect(thumb.queryByTestId('asset-details-thumb-image')).toBeNull()
    expect(thumb.getByTestId('asset-file-tile')).toHaveAttribute(
      'data-kind',
      'image',
    )
  })

  it('draws a large tile with the extension for a file no viewer shows', async () => {
    const weights = asset('weights.safetensors')
    await renderModal(weights, [weights])

    const viewer = within(screen.getByTestId('asset-details-viewer'))

    expect(viewer.getByTestId('asset-file-tile')).toHaveTextContent(
      '.safetensors',
    )
  })

  it('ends the filmstrip with the last asset when nothing is loading', async () => {
    await renderModal(image)

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /more assets/ }),
    ).not.toBeInTheDocument()
  })

  it.for([
    { name: 'sky.exr', preview: 'hdr-preview' },
    { name: 'model.glb', preview: 'model-preview' },
  ])(
    'previews $name and opens its viewer from Controls',
    async ({ name, preview }) => {
      const open = asset(name)
      const { onOpenControls } = await renderModal(open, [image, open])

      expect(await screen.findByTestId(preview)).toHaveTextContent(name)

      await userEvent.click(screen.getByRole('button', { name: 'Controls' }))

      expect(onOpenControls).toHaveBeenCalledWith(open)
    },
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
          onKey,
        })
        return () => h('div')
      },
    })
    const open = asset('sky.exr')
    await renderModal(open, [open], undefined, hdrPreview)

    await userEvent.click(
      await screen.findByRole('button', { name: 'Zoom: 137%' }),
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
      screen.queryByRole('button', { name: 'Controls' }),
    ).not.toBeInTheDocument()
  })

  describe('open as workflow', () => {
    const { openWorkflow } = useMediaAssetActions()

    it('closes once the workflow opens', async () => {
      vi.mocked(openWorkflow).mockResolvedValue(true)
      const { onClose } = await renderModal(image)

      await userEvent.click(
        screen.getByRole('button', { name: 'Open as workflow' }),
      )

      expect(openWorkflow).toHaveBeenCalledWith(image)
      await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    })

    it('opens the workflow once when the menu asks while the button is pending', async () => {
      let finish: (opened: boolean) => void = () => {}
      vi.mocked(openWorkflow).mockReturnValue(
        new Promise((resolve) => (finish = resolve)),
      )
      const { onClose } = await renderModal(image)

      await userEvent.click(
        screen.getByRole('button', { name: 'Open as workflow' }),
      )
      await userEvent.click(
        screen.getByRole('button', { name: 'More options' }),
      )
      await userEvent.click(
        screen.getByRole('menuitem', { name: 'Open as workflow in new tab' }),
      )
      finish(true)

      await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce())
      expect(openWorkflow).toHaveBeenCalledOnce()
    })

    it('stays open when the user stepped to another asset before the workflow opened', async () => {
      let finish: (opened: boolean) => void = () => {}
      vi.mocked(openWorkflow).mockReturnValue(
        new Promise((resolve) => (finish = resolve)),
      )
      const { onClose, rerender } = await renderModal(image)

      await userEvent.click(
        screen.getByRole('button', { name: 'Open as workflow' }),
      )
      await rerender({ asset: video, index: 1 })
      finish(true)

      await vi.waitFor(() =>
        expect(
          screen.getByRole('button', { name: 'Open as workflow' }),
        ).toBeEnabled(),
      )
      expect(onClose).not.toHaveBeenCalled()
    })

    it('closes once the menu opens the workflow', async () => {
      vi.mocked(openWorkflow).mockResolvedValue(true)
      const { onClose } = await renderModal(image)

      await userEvent.click(
        screen.getByRole('button', { name: 'More options' }),
      )
      await userEvent.click(
        screen.getByRole('menuitem', { name: 'Open as workflow in new tab' }),
      )

      await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce())
    })

    it('stays open when the workflow cannot be opened', async () => {
      vi.mocked(openWorkflow).mockResolvedValue(false)
      const { onClose } = await renderModal(image)

      await userEvent.click(
        screen.getByRole('button', { name: 'Open as workflow' }),
      )

      await vi.waitFor(() => expect(openWorkflow).toHaveBeenCalled())
      expect(onClose).not.toHaveBeenCalled()
    })

    it('is offered for a generated video that only carries the temp tag', async () => {
      const open = asset('clip.mp4', { tags: ['temp'] })
      await renderModal(open, [open])

      expect(
        screen.getByRole('button', { name: 'Open as workflow' }),
      ).toBeInTheDocument()
      await userEvent.click(
        screen.getByRole('button', { name: 'More options' }),
      )
      expect(
        screen.getByRole('menuitem', { name: 'Open as workflow in new tab' }),
      ).toBeInTheDocument()
    })

    it('is not offered for an import that cannot carry a workflow', async () => {
      const open = asset('photo.jpg', { tags: ['input'] })
      await renderModal(open, [open])

      expect(
        screen.queryByRole('button', { name: 'Open as workflow' }),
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

    async function loadImage(naturalWidth: number, naturalHeight: number) {
      const picture = screen.getByTestId('asset-details-image')
      Object.defineProperties(picture, {
        naturalWidth: { value: naturalWidth },
        naturalHeight: { value: naturalHeight },
      })
      await fireEvent.load(picture)
    }

    it('shows the kind, when it was made and the file facts', async () => {
      vi.stubEnv('TZ', 'America/Los_Angeles')
      const open = asset('photo.png', {
        size: 2048,
        metadata: { width: 1024, height: 768 },
      })
      await renderModal(open, [open])

      expect(
        info().getByText('Image · Created 1/1/2026, 4:00:00 AM'),
      ).toBeVisible()
      expect(facts()).toEqual(['PNG', '1024 × 768', '2 KB'])
      expect(rows()).toEqual([])
    })

    it.for([
      {
        name: 'the loaded image when the record has none',
        metadata: undefined,
        expected: '640 × 480',
      },
      {
        name: 'the record even after the image loads at another size',
        metadata: { width: 1024, height: 768 },
        expected: '1024 × 768',
      },
    ])('reads the size from $name', async ({ metadata, expected }) => {
      const open = asset('photo.png', { metadata })
      await renderModal(open, [open])

      await loadImage(640, 480)

      expect(facts()).toEqual(['PNG', expected])
    })

    it.for([
      {
        name: 'duration, frame rate and frame count',
        metadata: { duration: 63, fps: 23.976, frame_count: 1510 },
        expectedRows: [
          ['Duration', '1:03'],
          ['Frame rate', '23.98 fps'],
          ['Frames', '1,510'],
        ],
      },
      {
        name: 'hours for a long video',
        metadata: { duration: 4503.6 },
        expectedRows: [['Duration', '1:15:04']],
      },
    ])('shows $name for a video', async ({ metadata, expectedRows }) => {
      const open = asset('clip.mp4', { metadata })
      await renderModal(open, [open])

      expect(rows()).toEqual(expectedRows)
    })

    it.for([
      { assetManagementEnabled: true, lineagePanelEnabled: false, shown: 3 },
      { assetManagementEnabled: true, lineagePanelEnabled: true, shown: 3 },
      { assetManagementEnabled: false, lineagePanelEnabled: true, shown: 0 },
    ])(
      'shows $shown video rows with asset management $assetManagementEnabled and lineage $lineagePanelEnabled',
      async ({ shown, ...flags }) => {
        Object.assign(useFeatureFlags().flags, flags)
        const metadata = { duration: 63, fps: 24, frame_count: 1510 }
        const open = asset('clip.mp4', { metadata })
        await renderModal(open, [open])

        expect(rows()).toHaveLength(shown)
        expect(
          info().getByRole('button', { name: 'Open as workflow' }),
        ).toBeVisible()
        expect(
          info().getByRole('button', { name: 'More options' }),
        ).toBeVisible()
      },
    )

    it.for([
      { lineagePanelEnabled: false, cards: 0 },
      { lineagePanelEnabled: true, cards: 2 },
    ])(
      'puts "Saved in" and "Asset details" in $cards cards below their titles with lineage $lineagePanelEnabled',
      async ({ lineagePanelEnabled, cards }) => {
        Object.assign(useFeatureFlags().flags, {
          assetManagementEnabled: true,
          lineagePanelEnabled,
        })
        const open = asset('clip.mp4', { metadata: { duration: 63 } })
        await renderModal(open, [open])

        const titles = ['Saved in', 'Asset details'].map((name) =>
          info().getByRole('heading', { name }),
        )
        expect(
          titles.map((title) => title.classList.contains('uppercase')),
        ).toEqual([!lineagePanelEnabled, !lineagePanelEnabled])
        expect(
          info()
            .queryAllByTestId('asset-details-card')
            .filter((card) => !titles.some((title) => card.contains(title))),
        ).toHaveLength(cards)
        expect(rows()).toEqual([['Duration', '1:03']])
      },
    )

    it('reads the file type after the last folder of a nested name', async () => {
      const open = asset('renders.v2/final', { size: 0 })
      await renderModal(open, [open])

      expect(info().queryByRole('list', { name: 'File facts' })).toBeNull()
    })

    it('leaves out what the asset does not have', async () => {
      const open = asset('voice.flac', { size: 0 })
      await renderModal(open, [open])

      expect(facts()).toEqual(['FLAC'])
      expect(rows()).toHaveLength(0)
    })

    describe('asset identity', () => {
      const id = '0f8fad5b-d9cb-469f-a165-70867728950e'
      const hash = `blake3:${'ab'.repeat(32)}`

      function enableLineagePanel() {
        Object.assign(useFeatureFlags().flags, { lineagePanelEnabled: true })
        return vi
          .spyOn(ingestApiClient, 'get')
          .mockResolvedValue({ data: runWithoutCapture })
      }

      it.for([
        { lineage: true, tag: 'input' },
        { lineage: false, tag: 'input' },
        { lineage: true, tag: 'output' },
        { lineage: false, tag: 'output' },
      ])(
        'with the lineage flag $lineage, offers to open a PNG tagged $tag as a workflow',
        async ({ lineage, tag }) => {
          Object.assign(useFeatureFlags().flags, {
            lineagePanelEnabled: lineage,
          })
          vi.spyOn(ingestApiClient, 'get').mockResolvedValue({
            data: runWithoutCapture,
          })
          const open = asset('a.png', { id, hash, tags: [tag] })
          await renderModal(open, [open])

          expect(
            info().getByRole('button', { name: 'Open as workflow' }),
          ).toBeVisible()
          await userEvent.click(
            screen.getByRole('button', { name: 'More options' }),
          )
          expect(
            ['Open as workflow in new tab', 'Export workflow'].map(
              (name) => !!screen.queryByRole('menuitem', { name }),
            ),
          ).toEqual([true, true])
        },
      )

      it('reads no lineage while the flag is off', async () => {
        const get = vi.spyOn(ingestApiClient, 'get')
        const post = vi.spyOn(ingestApiClient, 'post')
        const open = asset('a.png', { id, hash })
        await renderModal(open, [open])
        await new Promise((resolve) => setTimeout(resolve))

        expect(get).not.toHaveBeenCalled()
        expect(useTelemetry()!.trackLineageEvent).not.toHaveBeenCalled()
        expect(post).not.toHaveBeenCalled()
        expect(
          info().queryByRole('region', { name: 'Generation details' }),
        ).not.toBeInTheDocument()
        expect(
          info().queryByRole('button', { name: 'Export history' }),
        ).not.toBeInTheDocument()
      })

      it.for([
        {
          file: 'a.png',
          tag: 'output',
          buttons: ['Export history', 'Open as workflow'],
        },
        { file: 'a.txt', tag: 'input', buttons: ['Export history'] },
      ])(
        'offers $buttons for a file tagged $tag while the flag is on',
        async ({ file, tag, buttons }) => {
          enableLineagePanel()
          const open = asset(file, { id, hash, tags: [tag] })
          await renderModal(open, [open])

          expect(
            info()
              .getAllByRole('button', { name: /^(Export|Open as) / })
              .map((button) => button.textContent.trim()),
          ).toEqual(buttons)
        },
      )

      it('shows how the open asset was made while the flag is on', async () => {
        const get = enableLineagePanel()
        const open = asset('a.png', { id, hash })
        await renderModal(open, [open])

        expect(
          await info().findByRole('region', { name: 'Generation details' }),
        ).toBeInTheDocument()
        expect(get.mock.calls.map(([url]) => url)).toEqual([
          expect.stringContaining(`/assets/${id}/lineage`),
        ])
      })

      it.for([
        { tag: 'input', explained: true },
        { tag: 'temp', explained: false },
        { tag: 'output', explained: false },
      ])(
        'without a readable run, calls a file tagged $tag an upload: $explained',
        async ({ tag, explained }) => {
          const get = enableLineagePanel().mockResolvedValue({
            data: { ...runWithoutCapture, job: null },
          })
          const open = asset('a.png', { id, hash, tags: [tag] })
          await renderModal(open, [open])
          await vi.waitFor(() => expect(get).toHaveBeenCalled())
          await vi.waitFor(() =>
            expect(
              info().queryByRole('region', {
                name: 'Generation details',
                busy: true,
              }),
            ).not.toBeInTheDocument(),
          )

          expect(!!info().queryByText(/This file was uploaded/)).toBe(explained)
        },
      )

      const ORIGINAL_ID = '1f8fad5b-d9cb-469f-a165-70867728950e'
      const FAILURE = "History can't load right now"

      function openWithOrigin(
        edit: AssetLineageResponse['asset']['edit'],
        failedReads = 0,
        name = 'a.png',
      ) {
        let failuresLeft = failedReads
        const get = enableLineagePanel().mockImplementation(async (url) => {
          if (url.endsWith('/lineage')) {
            const sources = [{ asset_id: ORIGINAL_ID, job_id: null }]
            const opened = { ...runWithoutCapture.asset, edit, sources }
            return { data: { ...runWithoutCapture, asset: opened } }
          }
          if (failuresLeft-- > 0) throw new Error('refused')
          return { data: asset('original.png', { id: ORIGINAL_ID }) }
        })
        return { get, rendered: renderModal(asset(name, { id, hash })) }
      }

      const details = () =>
        info().getByRole('region', { name: 'Asset details' })

      it.for([
        { state: 'loads', failedReads: 0, line: /^This file is identical to/ },
        { state: 'fails to load', failedReads: 1, line: FAILURE },
      ])(
        'names an identical file above every section when it $state, reading the lineage once',
        async ({ failedReads, line }) => {
          const { get, rendered } = openWithOrigin(null, failedReads)
          await rendered
          const banner = await info().findByText(line)

          const regions = info().getAllByRole('region')
          expect(
            regions.map((region) => region.getAttribute('aria-label')),
          ).toEqual([
            'Saved in',
            'Asset details',
            'Generation details',
            'Sources',
          ])
          expect(
            banner.compareDocumentPosition(regions[0]) &
              Node.DOCUMENT_POSITION_FOLLOWING,
          ).toBeTruthy()
          expect(get.mock.calls.map(([url]) => url)).toEqual([
            expect.stringContaining(`/assets/${id}/lineage`),
            expect.stringMatching(new RegExp(`/assets/${ORIGINAL_ID}$`)),
          ])
        },
      )

      it('names an identical file with the title of the open one as another file', async () => {
        await openWithOrigin(null, 0, 'original.png').rendered

        expect(
          await info().findByText(/^This file is identical to/),
        ).toHaveTextContent(
          'This file is identical to another file named original.png.',
        )
      })

      it.for([
        {
          edit: { via: 'edited', claimed: true },
          note: "The uploader says they edited this in the mask editor, but we can't confirm that.",
        },
        {
          edit: { via: 'stripped', claimed: false },
          note: 'This file was uploaded without its saved workflow.',
        },
      ])(
        'ends Asset details with the file an upload was $edit.via from, reading the lineage once',
        async ({ edit, note }) => {
          const { get, rendered } = openWithOrigin(edit)
          await rendered
          await info().findByRole('button', { name: 'original.png' })

          expect(details()).toHaveTextContent(
            new RegExp(
              `Content hash.*Edited from\\s*original\\.png\\s*${note}$`,
            ),
          )
          expect(info().getAllByText(/^Edited from/)).toHaveLength(1)
          expect(get.mock.calls.map(([url]) => url)).toEqual([
            expect.stringContaining(`/assets/${id}/lineage`),
            expect.stringMatching(new RegExp(`/assets/${ORIGINAL_ID}$`)),
          ])
        },
      )

      it('retries the file it was edited from inside Asset details, then opens it', async () => {
        const user = userEvent.setup()
        await openWithOrigin({ via: 'edited', claimed: true }, 1).rendered
        await info().findByText(FAILURE)

        expect(within(details()).getByText(FAILURE)).toBeVisible()
        await user.click(
          within(details()).getByRole('button', { name: 'Try again' }),
        )
        await user.click(
          await within(details()).findByRole('button', {
            name: 'original.png',
          }),
        )

        expect(
          screen.getByRole('dialog', { name: 'original.png' }),
        ).toBeVisible()
      })

      it('leaves the focus on the dialog when the lineage arrives', async () => {
        enableLineagePanel()
        const open = asset('a.png', { id, hash })
        await renderModal(open, [open])
        await info().findByText('Ran on')

        expect(screen.getByRole('dialog')).toHaveFocus()
      })

      describe('opening a source', () => {
        const photoId = '1f8fad5b-d9cb-469f-a165-70867728950e'
        const copyId = '2f8fad5b-d9cb-469f-a165-70867728950e'
        const names = new Map([
          [photoId, 'photo-used.png'],
          [copyId, 'copy.png'],
        ])
        const photo = lineageInput({ asset_id: photoId })
        const copies = lineageInput({
          state: 'ambiguous',
          slot: 'mask',
          groups: [copyId, photoId].map((copy) => ({
            asset_ids: [copy],
            count: 1,
            edit: null,
            sources: [],
            sources_truncated: false,
          })),
        })
        const night = asset('night.png', { id, hash })
        const viewer = () => screen.getByTestId('asset-details-image')
        const filmstrip = () =>
          within(screen.getByRole('list', { name: 'Assets in this list' }))

        async function openNight() {
          enableLineagePanel()
          vi.spyOn(ingestApiClient, 'get').mockImplementation(async (url) => {
            const at = url.replace(/^.*\/assets\//, '')
            if (at === `${id}/lineage`)
              return { data: { ...runWithoutCapture, inputs: [photo, copies] } }
            if (at.endsWith('/lineage')) return { data: runWithoutCapture }
            return {
              data: asset(names.get(at) ?? at, { id: at, tags: ['input'] }),
            }
          })
          const props = await renderModal(night, [night, image])
          await info().findByRole('button', { name: /photo-used\.png/ })
          return { ...props, user: userEvent.setup() }
        }

        it('shows the source and comes back to the file it made', async () => {
          const { user } = await openNight()
          await user.click(
            info().getByRole('button', { name: /photo-used\.png/ }),
          )

          expect(
            screen.getByRole('dialog', { name: 'photo-used.png' }),
          ).toHaveFocus()
          expect(viewer()).toHaveAttribute('alt', 'photo-used.png')
          expect(
            await info().findByText('Made without any files'),
          ).toBeVisible()

          await user.click(info().getByRole('button', { name: 'night.png' }))

          expect(
            screen.getByRole('dialog', { name: 'night.png' }),
          ).toHaveFocus()
          expect(viewer()).toHaveAttribute('alt', 'night.png')
          expect(
            info().queryByRole('navigation', { name: 'Files you opened' }),
          ).not.toBeInTheDocument()
        })

        it('lists the copies beside the same file, then opens one', async () => {
          const { user } = await openNight()
          await user.click(
            info().getByRole('button', { name: /Same content as 2 files/ }),
          )

          expect(screen.getByRole('dialog')).toHaveFocus()
          expect(viewer()).toHaveAttribute('alt', 'night.png')
          expect(
            info().queryByRole('region', { name: 'Sources' }),
          ).not.toBeInTheDocument()

          await user.click(await info().findByRole('button', { name: /^copy/ }))
          expect(viewer()).toHaveAttribute('alt', 'copy.png')

          await user.click(info().getByRole('button', { name: 'Back' }))
          expect(viewer()).toHaveAttribute('alt', 'night.png')
          expect(
            info().getByRole('region', { name: 'Same content as 2 files' }),
          ).toBeVisible()
        })

        const opens = () =>
          vi
            .mocked(useTelemetry()!.trackLineageEvent)
            .mock.calls.flatMap(([{ name, properties }]) =>
              name === 'lineage:panel_opened' ? [properties] : [],
            )

        it('counts an opened source and the return as files shown', async () => {
          const { user } = await openNight()
          await user.click(
            info().getByRole('button', { name: /photo-used\.png/ }),
          )
          await info().findByText('Made without any files')
          await user.click(info().getByRole('button', { name: 'night.png' }))

          await vi.waitFor(() =>
            expect(opens()).toEqual([
              { is_upload: false },
              { is_upload: true },
              { is_upload: false },
            ]),
          )
        })

        it('does not count a list of copies or a refreshed record as another file', async () => {
          const { user, rerender } = await openNight()
          await user.click(
            info().getByRole('button', { name: /Same content as 2 files/ }),
          )
          await user.click(info().getByRole('button', { name: 'Back' }))
          await rerender({ asset: { ...night } })
          await nextTick()

          expect(opens()).toEqual([{ is_upload: false }])
        })

        it('counts the file again only once it is back on screen after its copies', async () => {
          const { user } = await openNight()
          const sentNames = () =>
            vi
              .mocked(useTelemetry()!.trackLineageEvent)
              .mock.calls.map(([{ name }]) => name)
          const fileShown = ['lineage:panel_opened', 'lineage:inputs_viewed']
          const openList = () =>
            user.click(
              info().getByRole('button', { name: /Same content as 2 files/ }),
            )
          const openCopy = async () => {
            await user.click(
              await info().findByRole('button', { name: /^copy/ }),
            )
            await info().findByText('Made without any files')
          }
          const goBack = () =>
            user.click(info().getByRole('button', { name: 'Back' }))
          const hiddenSourcesLoaded = () =>
            info().findByRole('region', { name: 'Sources', hidden: true })

          await openList()
          await openCopy()
          await goBack()
          await hiddenSourcesLoaded()
          await openCopy()
          await goBack()
          await hiddenSourcesLoaded()
          expect(sentNames()).toEqual([
            ...fileShown,
            ...fileShown,
            ...fileShown,
          ])

          await goBack()
          await vi.waitFor(() =>
            expect(sentNames()).toEqual([
              ...fileShown,
              ...fileShown,
              ...fileShown,
              ...fileShown,
            ]),
          )
        })

        it('starts over when the dialog moves to another file', async () => {
          const { user, rerender } = await openNight()
          await user.click(
            info().getByRole('button', { name: /photo-used\.png/ }),
          )
          await rerender({ asset: image, index: 1 })

          expect(viewer()).toHaveAttribute('alt', 'photo.png')
          expect(
            info().queryByRole('navigation', { name: 'Files you opened' }),
          ).not.toBeInTheDocument()
        })

        it('opens the workflow of a generated source from its job', async () => {
          const { openWorkflow } = useMediaAssetActions()
          enableLineagePanel()
          vi.spyOn(ingestApiClient, 'get').mockImplementation(async (url) => {
            const at = url.replace(/^.*\/assets\//, '')
            if (at === `${id}/lineage`)
              return { data: { ...runWithoutCapture, inputs: [photo] } }
            if (at.endsWith('/lineage')) return { data: runWithoutCapture }
            return {
              data: asset('photo-used.png', {
                id: at,
                tags: ['output'],
                job_id: '3f8fad5b-d9cb-469f-a165-70867728950e',
              }),
            }
          })
          await renderModal(night, [night, image])
          const user = userEvent.setup()
          await user.click(
            await info().findByRole('button', { name: /photo-used\.png/ }),
          )
          await user.click(
            screen.getByRole('button', { name: 'Open as workflow' }),
          )

          expect(openWorkflow).toHaveBeenCalledWith(
            expect.objectContaining({
              id: photoId,
              user_metadata: expect.objectContaining({
                jobId: '3f8fad5b-d9cb-469f-a165-70867728950e',
              }),
            }),
          )
        })

        it('returns to the open file when it is picked in the filmstrip', async () => {
          const { user } = await openNight()
          await user.click(
            info().getByRole('button', { name: /photo-used\.png/ }),
          )
          await user.click(
            filmstrip().getByRole('button', { name: 'night.png' }),
          )

          expect(viewer()).toHaveAttribute('alt', 'night.png')
        })
      })

      it('shows neither the id nor the hash while the flag is off', async () => {
        const open = asset('a.png', { id, hash })
        await renderModal(open, [open])

        expect(rows()).toEqual([])
        expect(
          info().queryByRole('region', { name: 'Asset details' }),
        ).not.toBeInTheDocument()
      })

      it('shows the id and the hash shortened, with the whole value on hover', async () => {
        enableLineagePanel()
        const open = asset('a.png', { id, hash })
        await renderModal(open, [open])

        expect(info().getByText('0f8fad5b…70867728950e')).toHaveAttribute(
          'title',
          id,
        )
        expect(
          info().getByText('blake3:abababab…abababababab'),
        ).toHaveAttribute('title', hash)
      })

      it('leaves out the hash until the asset has one', async () => {
        enableLineagePanel()
        const open = asset('a.png', { id })
        await renderModal(open, [open])

        expect(
          info().getByRole('button', { name: 'Copy asset ID' }),
        ).toBeVisible()
        expect(
          info().queryByRole('button', { name: 'Copy content hash' }),
        ).not.toBeInTheDocument()
      })

      it.for([
        { name: 'Copy asset ID', value: id },
        { name: 'Copy content hash', value: hash },
      ])(
        '$name copies the whole value and says so',
        async ({ name, value }) => {
          enableLineagePanel()
          const open = asset('a.png', { id, hash })
          await renderModal(open, [open])
          const user = userEvent.setup()

          await user.click(info().getByRole('button', { name }))

          await vi.waitFor(() =>
            expect(
              info()
                .getAllByRole('status')
                .map((status) => status.textContent.trim())
                .filter(Boolean),
            ).toEqual(['Copied']),
          )
          expect(screen.getByTestId('tooltip-text')).toHaveTextContent('Copied')
          const button = info().getByRole('button', { name })
          expect(button).not.toHaveAccessibleDescription()
          await user.hover(info().getByText('Content hash'))
          expect(screen.getByTestId('tooltip-text')).toBeInTheDocument()
          expect(await navigator.clipboard.readText()).toBe(value)
          expect(info().queryByRole('alert')).not.toBeInTheDocument()
        },
      )

      it('closes only the "Copied" tooltip on the first Escape', async () => {
        enableLineagePanel()
        const open = asset('a.png', { id, hash })
        await renderModal(open, [open])
        const user = userEvent.setup()
        await user.click(info().getByRole('button', { name: 'Copy asset ID' }))
        await screen.findByTestId('tooltip-text')

        await user.keyboard('{Escape}')

        expect(screen.queryByTestId('tooltip-text')).not.toBeInTheDocument()
        expect(screen.getByRole('dialog', { name: 'a.png' })).toBeVisible()
      })

      it('offers the whole value to select when copying fails, until a copy works', async () => {
        enableLineagePanel()
        const open = asset('a.png', { id, hash })
        await renderModal(open, [open])
        const user = userEvent.setup()
        const write = vi
          .spyOn(navigator.clipboard, 'writeText')
          .mockRejectedValueOnce(new Error('denied'))
        const button = info().getByRole('button', { name: 'Copy content hash' })

        await user.click(button)

        expect(await info().findByRole('alert')).toHaveTextContent(
          "Couldn't copy. Select the text and copy it yourself.",
        )
        const field = info().getByRole<HTMLInputElement>('textbox', {
          name: 'Content hash',
        })
        expect(field).toHaveValue(hash)
        await user.click(field)
        expect(field.selectionEnd! - field.selectionStart!).toBe(hash.length)

        await user.click(button)

        await vi.waitFor(() =>
          expect(info().queryByRole('alert')).not.toBeInTheDocument(),
        )
        expect(write).toHaveBeenLastCalledWith(hash)
      })
    })

    it('starts the next asset at the top of the details, without the size of the last one', async () => {
      const first = asset('a.png')
      const second = asset('b.png')
      const { rerender } = await renderModal(first, [first, second])
      const details = info().getByRole('group', { name: 'Details' })
      details.scrollTop = 120
      await loadImage(640, 480)
      expect(facts()).toEqual(['PNG', '640 × 480'])

      await rerender({ asset: second, index: 1 })

      expect(details.scrollTop).toBe(0)
      expect(facts()).toEqual(['PNG'])

      await loadImage(320, 200)

      expect(facts()).toEqual(['PNG', '320 × 200'])
    })

    it('leaves out where a Cloud asset is saved', async () => {
      distribution.isCloud = true
      onTestFinished(() => {
        distribution.isCloud = false
      })
      const open = asset('a.png', { size: 2048 })
      await renderModal(open, [open])

      expect(facts()).toEqual(['PNG', '2 KB'])
      expect(
        info().queryByRole('region', { name: 'Saved in' }),
      ).not.toBeInTheDocument()
    })

    it.for([
      {
        name: 'generated into the output root',
        fields: { preview_url: '/view?filename=a.png' },
        folder: 'output',
        source: 'Generated',
      },
      {
        name: 'generated into a subfolder',
        fields: { preview_url: '/view?filename=a.png&subfolder=portraits' },
        folder: 'output/portraits',
        source: 'Generated',
      },
      {
        name: 'imported',
        fields: { tags: ['input'] },
        folder: 'input',
        source: 'Imported',
      },
      {
        name: 'imported into a folder known only from its loader path',
        fields: { tags: ['input'], loader_path: 'portraits/a.png' },
        folder: 'input/portraits',
        source: 'Imported',
      },
      {
        name: 'stored by hash in a nested folder',
        fields: {
          hash: 'blake3:abc',
          loader_path: 'renders/day-2/a.png',
          preview_url: '/api/assets/a/content',
        },
        folder: 'output/renders/day-2',
        source: 'Generated',
      },
      {
        name: 'generated into a folder that differs from its loader path',
        fields: {
          loader_path: 'raw/a.png',
          user_metadata: { subfolder: 'curated' },
        },
        folder: 'output/curated',
        source: 'Generated',
      },
      {
        name: 'generated as a temporary preview',
        fields: { preview_url: '/view?filename=a.png&type=temp' },
        folder: 'temp',
        source: 'Generated',
      },
      {
        name: 'generated as a temporary preview tagged by the assets API',
        fields: { tags: ['output', 'temp'] },
        folder: 'temp',
        source: 'Generated',
      },
      {
        name: 'imported, even when it also carries a temp tag',
        fields: { tags: ['input', 'temp'] },
        folder: 'input',
        source: 'Imported',
      },
      {
        name: 'imported, even when its preview is served from temp',
        fields: {
          tags: ['input'],
          preview_url: '/view?filename=a.png&type=temp',
        },
        folder: 'input',
        source: 'Imported',
      },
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
          new RegExp(`Saved in\\s*${folder}\\s*·\\s*${source}$`),
        )
      },
    )
  })
})
