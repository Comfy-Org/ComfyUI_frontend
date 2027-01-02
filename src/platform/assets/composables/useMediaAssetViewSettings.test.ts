import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import type { MediaAssetViewMode } from '@/platform/assets/components/mediaAssetViewOptions'
import { useMediaAssetViewSettings } from '@/platform/assets/composables/useMediaAssetViewSettings'

vi.mock(import('@/composables/useFeatureFlags'))

const VIEW_MODE_KEY = 'Comfy.Assets.Sidebar.ViewMode'
const VIEW_SETTINGS_KEY = 'Comfy.Assets.Sidebar.ViewSettings'

function openPanel({ assetManagement }: { assetManagement: boolean }) {
  const { flags } = useFeatureFlags()
  vi.mocked(flags).assetsEnabled = true
  vi.mocked(flags).assetManagementEnabled = assetManagement
  const scope = effectScope()
  onTestFinished(() => scope.stop())
  return scope.run(useMediaAssetViewSettings)!
}

describe('useMediaAssetViewSettings', () => {
  beforeEach(() => localStorage.clear())

  describe.for([true, false])(
    'before a setting is chosen, with asset management %s',
    (assetManagement) => {
      it.for([
        { viewMode: 'list', isListView: true, cardSize: 'large' },
        { viewMode: 'grid-small', isListView: false, cardSize: 'medium' },
        { viewMode: 'grid', isListView: false, cardSize: 'large' },
      ] as const)(
        'keeps the $viewMode view',
        ({ viewMode, isListView, cardSize }) => {
          localStorage.setItem(VIEW_MODE_KEY, viewMode)

          const panel = openPanel({ assetManagement })

          expect(panel.isListView.value).toBe(isListView)
          expect(panel.cardSize.value).toBe(cardSize)
          expect(localStorage.getItem(VIEW_SETTINGS_KEY)).toBeNull()
        },
      )
    },
  )

  it('remembers the chosen settings without touching the view mode', async () => {
    localStorage.setItem(VIEW_MODE_KEY, 'grid-small')
    const panel = openPanel({ assetManagement: true })

    panel.viewSettings.value = { layout: 'list', cardSize: 'small' }
    await nextTick()

    expect(openPanel({ assetManagement: true }).viewSettings.value).toEqual({
      layout: 'list',
      cardSize: 'small',
    })
    const withoutAssetManagement = openPanel({ assetManagement: false })
    expect(withoutAssetManagement.viewSettings.value).toBeUndefined()
    expect(withoutAssetManagement.isListView.value).toBe(false)
    expect(withoutAssetManagement.cardSize.value).toBe('medium')
  })

  it.for(['{"layout":"grid","cardSize":"huge"}', 'not json'])(
    'falls back to the view mode when %s is stored',
    (stored) => {
      const viewMode: MediaAssetViewMode = 'grid-small'
      localStorage.setItem(VIEW_MODE_KEY, viewMode)
      localStorage.setItem(VIEW_SETTINGS_KEY, stored)

      expect(openPanel({ assetManagement: true }).viewSettings.value).toEqual({
        layout: 'grid',
        cardSize: 'medium',
      })
    },
  )
})
