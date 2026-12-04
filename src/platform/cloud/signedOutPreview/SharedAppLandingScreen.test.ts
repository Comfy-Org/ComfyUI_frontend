import { getActivePinia } from 'pinia'
import { render, screen } from '@testing-library/vue'
import { ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { fromAny } from '@total-typescript/shoehorn'

import SharedAppLanding from '@/platform/cloud/signedOutPreview/SharedAppLanding.vue'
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
        example: 'Made with {model}',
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
    useSharedAppLanding().value = {
      shareId: 'share1',
      title: 'Mouse to video',
      inputs: [],
      example: {
        src: '/templates/video_minimax_h3_i2v-1.webp',
        model: 'MiniMax H3'
      }
    }
  })

  it('shows the workflow example before anything has run', () => {
    renderLanding()

    expect(screen.getByTestId('shared-app-landing-example')).toBeTruthy()
    expect(screen.getByText('Made with MiniMax H3')).toBeTruthy()
    expect(screen.queryByTestId('shared-app-landing-result')).toBeNull()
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
    expect(screen.queryByText('Made with MiniMax H3')).toBeNull()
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
