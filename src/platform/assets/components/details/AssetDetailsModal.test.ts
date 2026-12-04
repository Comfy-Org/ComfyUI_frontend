import type { AssetItem } from '@comfyorg/assets-core/schema'
import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import AssetDetailsModal from '@/platform/assets/components/details/AssetDetailsModal.vue'

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: false,
  isDesktop: false,
  isNightly: false
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: { close: 'Close', previous: 'Previous', next: 'Next' },
      assetDetails: { filmstrip: 'Assets in this list' }
    }
  }
})

function asset(name: string): AssetItem {
  return {
    id: name,
    name,
    tags: ['output'],
    preview_url: `/thumb/${name}`,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z'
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

async function renderModal(open: AssetItem | undefined, list = assets) {
  const onClose = vi.fn()
  const onStep = vi.fn()
  const onSelect = vi.fn()
  render(AssetDetailsModal, {
    props: {
      asset: open,
      assets: list,
      index: open ? list.indexOf(open) : -1,
      onClose,
      onStep,
      onSelect
    },
    global: {
      plugins: [i18n],
      stubs: {
        ComfyImage: {
          props: ['src', 'alt'],
          template: '<img data-testid="image-viewer" :alt="alt" />'
        },
        ResultVideo: {
          props: ['result'],
          template: '<video data-testid="video-viewer" tabindex="0" />'
        },
        ResultAudio: viewerStub('audio-viewer'),
        ResultText: viewerStub('text-viewer')
      }
    }
  })
  // The dialog's portal mounts its content one tick after the dialog opens.
  if (open) await screen.findByRole('dialog')
  return { onClose, onStep, onSelect }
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
    { open: image, viewer: 'image-viewer' },
    { open: video, viewer: 'video-viewer' },
    { open: audio, viewer: 'audio-viewer' },
    { open: text, viewer: 'text-viewer' }
  ])('shows $open.name in the $viewer', async ({ open, viewer }) => {
    await renderModal(open)

    expect(screen.getByTestId(viewer)).toBeVisible()
  })

  it('steps with the arrow buttons', async () => {
    const { onStep } = await renderModal(video)

    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    await userEvent.click(screen.getByRole('button', { name: 'Previous' }))

    expect(onStep.mock.calls).toEqual([[1], [-1]])
  })

  it('disables the arrow that leads past either end of the list', async () => {
    await renderModal(image, [image])

    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
  })

  it('steps with the arrow keys', async () => {
    const { onStep } = await renderModal(image)

    await userEvent.keyboard('{ArrowRight}{ArrowLeft}')

    expect(onStep.mock.calls).toEqual([[1], [-1]])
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
})
