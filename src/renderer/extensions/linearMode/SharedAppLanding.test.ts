import { getActivePinia } from 'pinia'
import { fireEvent, render, screen } from '@testing-library/vue'
import { ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { fromAny } from '@total-typescript/shoehorn'

import SharedAppLanding from '@/renderer/extensions/linearMode/SharedAppLanding.vue'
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

const COVER =
  'https://comfy-hub-assets.comfy.org/cdn-cgi/image/width=640,format=auto,quality=82/uploads/cover.png'
const COVER_VIDEO = 'https://comfy-hub-assets.comfy.org/uploads/cover.mp4'

function setExample(
  example: { kind: 'image' | 'video'; src: string } | undefined
) {
  useSharedAppLanding().value = {
    shareId: 'share1',
    title: 'Mouse to video',
    inputs: [],
    example
  }
}

function exampleBox(): HTMLElement {
  return screen.getByTestId('shared-app-landing-media')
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

  it('shows the Hub cover picture before anything has run', () => {
    renderLanding()

    expect(
      screen.getByTestId('shared-app-landing-example').getAttribute('src')
    ).toBe(COVER)
    expect(screen.queryByText(/Made with/)).toBeNull()
    expect(screen.queryByTestId('shared-app-landing-result')).toBeNull()
  })

  it('plays a video Hub cover muted on a loop', () => {
    setExample({ kind: 'video', src: COVER_VIDEO })

    renderLanding()

    const example = screen.getByTestId<HTMLVideoElement>(
      'shared-app-landing-example-video'
    )
    expect(example.getAttribute('src')).toBe(COVER_VIDEO)
    expect(example.autoplay).toBe(true)
    expect(example.muted).toBe(true)
    expect(example.loop).toBe(true)
    expect(example.hasAttribute('playsinline')).toBe(true)
    expect(screen.queryByTestId('shared-app-landing-example')).toBeNull()
  })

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
    'hides a $kind cover that fails to load and keeps the no-example layout',
    async ({ kind, src, testId }) => {
      setExample({ kind, src })
      renderLanding()

      await fireEvent.error(screen.getByTestId(testId))

      expect(screen.queryByTestId(testId)).toBeNull()
      expect(exampleBox().className).toContain('aspect-video')
    }
  )

  it('keeps the no-example layout for a share with no Hub cover', () => {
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

  it('shows a finished picture through the app-mode output preview', () => {
    state.assets = [fromAny<AssetItem, unknown>({ id: 'asset1' })]
    state.outputsByAsset.set('asset1', [picture])

    renderLanding()

    expect(screen.getByTestId('shared-app-landing-result').dataset.file).toBe(
      'Flux_00001_.png'
    )
    expect(screen.queryByTestId('shared-app-landing-result-video')).toBeNull()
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
