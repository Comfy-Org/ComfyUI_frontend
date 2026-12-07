import { getActivePinia } from 'pinia'
import { fireEvent, render, screen } from '@testing-library/vue'
import { ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { fromAny } from '@total-typescript/shoehorn'

import SharedAppLanding from '@/renderer/extensions/linearMode/SharedAppLanding.vue'
import type { ShareExample } from '@/platform/cloud/signedOutPreview/shareExample'
import { useSharedAppLanding } from '@/platform/cloud/signedOutPreview/sharedAppLanding'

const state = vi.hoisted(() => ({
  guest: false,
  historyCalls: 0,
  assets: [] as unknown[],
  outputsByAsset: new Map<string, unknown[]>()
}))

vi.mock(import('@/scripts/app'))

vi.mock(import('@/platform/cloud/signedOutPreview/signedOutPreview'), () => ({
  isSignedOutPreview: () => state.guest
}))

vi.mock(import('@/platform/cloud/signedOutPreview/signUpGate'), () => ({
  blockForSignUp: () => false
}))

vi.mock<unknown>(
  import('@/renderer/extensions/linearMode/useOutputHistory'),
  () => ({
    useOutputHistory: () => {
      state.historyCalls += 1
      return {
        outputs: { items: ref(state.assets) },
        allOutputs: (asset?: { id: string }) =>
          (asset && state.outputsByAsset.get(asset.id)) ?? []
      }
    }
  })
)

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      menu: { run: 'Run' },
      sharedAppLanding: {
        starting: 'Starting your run',
        queued: 'Your run is in the queue',
        running: 'Running now'
      }
    }
  }
})

const video = fromAny<AugmentedResultItem, unknown>({
  filename: 'MiniMax_H3_00001_.mp4',
  type: 'output',
  nodeId: '9',
  url: '/api/view?filename=MiniMax_H3_00001_.mp4'
})

const picture = fromAny<AugmentedResultItem, unknown>({
  filename: 'Flux_00001_.png',
  type: 'output',
  nodeId: '9',
  url: '/api/view?filename=Flux_00001_.png'
})

function resultVideo(): HTMLVideoElement {
  return screen.getByTestId<HTMLVideoElement>('shared-app-landing-result-video')
}

const COVER = '/api/v1/catalog/media/media-1/version-1'
const COVER_VIDEO = '/api/v1/catalog/media/media-2/version-2'
const STILL = '/api/v1/catalog/media/still-1/version-3'

function setExample(example: ShareExample | undefined, description?: string) {
  useSharedAppLanding().value = {
    shareId: 'share1',
    title: 'Mouse to video',
    description,
    inputs: [],
    example
  }
}

function exampleBox(): HTMLElement {
  return screen.getByTestId('shared-app-landing-media')
}

function still(): HTMLImageElement | null {
  return screen.queryByTestId<HTMLImageElement>(
    'shared-app-landing-example-still'
  )
}

function fullExample(kind: ShareExample['kind']): HTMLElement {
  return screen.getByTestId(
    kind === 'video'
      ? 'shared-app-landing-example-video'
      : 'shared-app-landing-example'
  )
}

function withNaturalSize(
  image: HTMLImageElement,
  width: number,
  height: number
) {
  Object.defineProperty(image, 'naturalWidth', { value: width })
  Object.defineProperty(image, 'naturalHeight', { value: height })
}

function renderLanding() {
  return render(SharedAppLanding, {
    global: {
      plugins: [getActivePinia()!, i18n],
      stubs: {
        AppModeWidgetList: { template: '<div />' },
        MediaOutputPreview: {
          props: ['output'],
          template:
            '<div data-testid="shared-app-landing-result" :data-file="output.filename" />'
        }
      }
    }
  })
}

describe('SharedAppLanding', () => {
  beforeEach(() => {
    state.guest = false
    state.historyCalls = 0
    state.assets = []
    state.outputsByAsset = new Map()
    setExample({ kind: 'image', src: COVER })
  })

  it('shows the catalog example picture before anything has run', () => {
    renderLanding()

    expect(
      screen.getByTestId('shared-app-landing-example').getAttribute('src')
    ).toBe(COVER)
    expect(screen.queryByText(/Made with/)).toBeNull()
    expect(screen.queryByTestId('shared-app-landing-result')).toBeNull()
  })

  it('plays a video example muted on a loop with its still as the poster', () => {
    setExample({ kind: 'video', src: COVER_VIDEO, still: STILL })

    renderLanding()

    const example = screen.getByTestId<HTMLVideoElement>(
      'shared-app-landing-example-video'
    )
    expect(example.getAttribute('src')).toBe(COVER_VIDEO)
    expect(example.getAttribute('poster')).toBe(STILL)
    expect(example.autoplay).toBe(true)
    expect(example.muted).toBe(true)
    expect(example.loop).toBe(true)
    expect(example.hasAttribute('playsinline')).toBe(true)
    expect(screen.queryByTestId('shared-app-landing-example')).toBeNull()
  })

  it.for([
    { kind: 'image' as const, src: COVER, loaded: 'load' as const },
    { kind: 'video' as const, src: COVER_VIDEO, loaded: 'loadedData' as const }
  ])(
    'shows the still at once and swaps in the full $kind example once it has loaded',
    async ({ kind, src, loaded }) => {
      setExample({ kind, src, still: STILL })
      renderLanding()

      expect(still()?.getAttribute('src')).toBe(STILL)
      expect(fullExample(kind).getAttribute('src')).toBe(src)
      expect(fullExample(kind).className).toContain('opacity-0')

      await fireEvent[loaded](fullExample(kind))

      expect(still()).toBeNull()
      expect(fullExample(kind).className).not.toContain('opacity-0')
    }
  )

  it.for([
    { kind: 'image' as const, src: COVER },
    { kind: 'video' as const, src: COVER_VIDEO }
  ])(
    'keeps the still and its box when the full $kind example fails',
    async ({ kind, src }) => {
      setExample({
        kind,
        src,
        still: STILL,
        size: { width: 1280, height: 720 }
      })
      renderLanding()

      await fireEvent.error(fullExample(kind))

      expect(still()?.getAttribute('src')).toBe(STILL)
      expect(
        screen.queryByTestId('shared-app-landing-example-video')
      ).toBeNull()
      expect(screen.queryByTestId('shared-app-landing-example')).toBeNull()
      expect(exampleBox().style.aspectRatio).toBe('1280 / 720')
    }
  )

  it.for([
    {
      kind: 'image' as const,
      src: COVER,
      testId: 'shared-app-landing-example'
    },
    {
      kind: 'video' as const,
      src: COVER_VIDEO,
      testId: 'shared-app-landing-example-video'
    }
  ])(
    'hides a $kind example with no still that fails to load and keeps the no-example layout',
    async ({ kind, src, testId }) => {
      setExample({ kind, src })
      renderLanding()

      await fireEvent.error(screen.getByTestId(testId))

      expect(screen.queryByTestId(testId)).toBeNull()
      expect(exampleBox().className).toContain('aspect-video')
    }
  )

  it('shows a full example with no still at once', () => {
    renderLanding()

    expect(still()).toBeNull()
    expect(fullExample('image').className).not.toContain('opacity-0')
  })

  it('sizes the box from the catalog size and keeps it through the swap', async () => {
    setExample({
      kind: 'video',
      src: COVER_VIDEO,
      still: STILL,
      size: { width: 720, height: 1280 }
    })
    renderLanding()

    expect(exampleBox().style.aspectRatio).toBe('720 / 1280')

    await fireEvent.loadedData(fullExample('video'))

    expect(still()).toBeNull()
    expect(exampleBox().style.aspectRatio).toBe('720 / 1280')
  })

  it("sizes the box from the still's own size when the catalog has none, and keeps it through the swap", async () => {
    setExample({ kind: 'image', src: COVER, still: STILL })
    renderLanding()
    expect(exampleBox().style.aspectRatio).toBe('')

    withNaturalSize(still()!, 960, 540)
    await fireEvent.load(still()!)

    expect(exampleBox().style.aspectRatio).toBe('960 / 540')

    await fireEvent.load(fullExample('image'))

    expect(still()).toBeNull()
    expect(exampleBox().style.aspectRatio).toBe('960 / 540')
  })

  it('leaves the box square when there is no size at all', () => {
    renderLanding()

    expect(exampleBox().style.aspectRatio).toBe('')
    expect(exampleBox().className).toContain('aspect-square')
  })

  it('puts the title, description, inputs and Run in one panel beside the example box', () => {
    setExample(
      { kind: 'image', src: COVER },
      'Turn one picture into a short video.'
    )
    renderLanding()

    const panel = screen.getByTestId('shared-app-landing-panel')
    expect(
      [
        screen.getByRole('heading', { name: 'Mouse to video' }),
        screen.getByTestId('shared-app-landing-description'),
        screen.getByTestId('shared-app-landing-inputs'),
        screen.getByTestId('shared-app-landing-run')
      ].filter((part) => !panel.contains(part))
    ).toEqual([])
    expect(panel.contains(exampleBox())).toBe(false)
    expect(
      exampleBox().contains(screen.getByTestId('shared-app-landing-example'))
    ).toBe(true)
  })

  it('keeps a finished result and the run status in the example box, outside the panel', () => {
    state.assets = [fromAny<AssetItem, unknown>({ id: 'asset1' })]
    state.outputsByAsset.set('asset1', [video])
    renderLanding()

    const panel = screen.getByTestId('shared-app-landing-panel')
    expect(exampleBox().contains(resultVideo())).toBe(true)
    expect(panel.contains(resultVideo())).toBe(false)
  })

  it('shows the catalog description under the title', () => {
    setExample(undefined, 'Turn one picture into a short video.')

    renderLanding()

    expect(
      screen.getByTestId('shared-app-landing-description').textContent
    ).toBe('Turn one picture into a short video.')
  })

  it('shows no description line when the share has none', () => {
    renderLanding()

    expect(screen.queryByTestId('shared-app-landing-description')).toBeNull()
  })

  it('keeps the no-example layout for a share with no catalog example', () => {
    setExample(undefined)

    renderLanding()

    expect(screen.queryByTestId('shared-app-landing-example')).toBeNull()
    expect(screen.queryByTestId('shared-app-landing-example-video')).toBeNull()
    expect(exampleBox().className).toContain('aspect-video')
  })

  it("replaces the example with the visitor's finished video, playing muted on a loop", () => {
    state.assets = [fromAny<AssetItem, unknown>({ id: 'asset1' })]
    state.outputsByAsset.set('asset1', [video])

    renderLanding()

    expect(resultVideo().getAttribute('src')).toBe(
      '/api/view?filename=MiniMax_H3_00001_.mp4'
    )
    expect(resultVideo().autoplay).toBe(true)
    expect(resultVideo().muted).toBe(true)
    expect(resultVideo().loop).toBe(true)
    expect(screen.queryByTestId('shared-app-landing-example')).toBeNull()
  })

  it("replaces the example with the visitor's finished picture, filling the box", () => {
    state.assets = [fromAny<AssetItem, unknown>({ id: 'asset1' })]
    state.outputsByAsset.set('asset1', [picture])

    renderLanding()

    const image = screen.getByTestId<HTMLImageElement>(
      'shared-app-landing-result-image'
    )
    expect(image.getAttribute('src')).toBe('/api/view?filename=Flux_00001_.png')
    expect(image.className).toContain('size-full')
    expect(screen.queryByTestId('shared-app-landing-result')).toBeNull()
    expect(screen.queryByTestId('shared-app-landing-result-video')).toBeNull()
    expect(screen.queryByTestId('shared-app-landing-example')).toBeNull()
  })

  it('skips a newer run with no outputs yet and shows the latest finished one', () => {
    state.assets = [
      fromAny<AssetItem, unknown>({ id: 'pending' }),
      fromAny<AssetItem, unknown>({ id: 'done' })
    ]
    state.outputsByAsset.set('done', [video])

    renderLanding()

    expect(resultVideo().getAttribute('src')).toBe(
      '/api/view?filename=MiniMax_H3_00001_.mp4'
    )
  })

  it('never reads job history for a signed-out guest', () => {
    state.guest = true

    renderLanding()

    expect(state.historyCalls).toBe(0)
    expect(screen.getByTestId('shared-app-landing-example')).toBeTruthy()
  })
})
