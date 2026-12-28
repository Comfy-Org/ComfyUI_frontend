import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { defineComponent, ref } from 'vue'

import MediaAssetSettingsMenu from '@/platform/assets/components/MediaAssetSettingsMenu.vue'
import type { SortBy } from '@/platform/assets/components/MediaAssetSettingsMenu.vue'
import { MEDIA_ASSET_VIEW_MODE } from '@/platform/assets/components/mediaAssetViewOptions'
import type {
  MediaAssetViewMode,
  MediaAssetViewSettings,
} from '@/platform/assets/components/mediaAssetViewOptions'

const KEYS = {
  list: 'sideToolbar.queueProgressOverlay.viewList',
  gridSmall: 'sideToolbar.mediaAssets.viewGridSmall',
  grid: 'sideToolbar.mediaAssets.viewGridLarge',
  newest: 'sideToolbar.mediaAssets.sortNewestFirst',
  oldest: 'sideToolbar.mediaAssets.sortOldestFirst',
  az: 'sideToolbar.mediaAssets.sortAToZ',
  za: 'sideToolbar.mediaAssets.sortZToA',
  longest: 'sideToolbar.mediaAssets.sortLongestFirst',
  fastest: 'sideToolbar.mediaAssets.sortFastestFirst',
  gridLayout: 'sideToolbar.queueProgressOverlay.viewGrid',
  decreaseCardSize: 'sideToolbar.mediaAssets.decreaseCardSize',
  increaseCardSize: 'sideToolbar.mediaAssets.increaseCardSize',
} as const

interface MountOptions {
  viewMode?: MediaAssetViewMode
  viewSettings?: MediaAssetViewSettings
  sortBy?: SortBy
  showSortOptions?: boolean
  showGenerationTimeSort?: boolean
}

function mountWithModels(options: MountOptions = {}) {
  const viewMode = ref<MediaAssetViewMode>(
    options.viewMode ?? MEDIA_ASSET_VIEW_MODE.list,
  )
  const viewSettings = ref(options.viewSettings)
  const sortBy = ref<SortBy>(options.sortBy ?? 'newest')

  const Host = defineComponent({
    components: { MediaAssetSettingsMenu },
    setup() {
      return {
        viewMode,
        viewSettings,
        sortBy,
        showSortOptions: options.showSortOptions ?? false,
        showGenerationTimeSort: options.showGenerationTimeSort ?? false,
      }
    },
    template: `
      <MediaAssetSettingsMenu
        v-model:viewMode="viewMode"
        v-model:viewSettings="viewSettings"
        v-model:sortBy="sortBy"
        :showSortOptions="showSortOptions"
        :showGenerationTimeSort="showGenerationTimeSort"
      />
    `,
  })

  const utils = render(Host, {
    global: {
      mocks: {
        $t: (key: string) => key,
      },
    },
  })
  return { ...utils, viewMode, viewSettings, sortBy, user: userEvent.setup() }
}

function getButton(label: string): HTMLElement {
  return screen.getByRole('button', { name: label })
}

describe('MediaAssetSettingsMenu', () => {
  describe('view-mode options (without view settings)', () => {
    it('renders list and both grid view options', () => {
      mountWithModels()
      expect(screen.queryByRole('meter')).toBeNull()
      expect(getButton(KEYS.list)).toBeTruthy()
      expect(getButton(KEYS.gridSmall)).toBeTruthy()
      expect(getButton(KEYS.grid)).toBeTruthy()
    })

    it.for([
      {
        label: KEYS.gridSmall,
        expected: MEDIA_ASSET_VIEW_MODE.gridSmall,
      },
      { label: KEYS.grid, expected: MEDIA_ASSET_VIEW_MODE.grid },
    ] as const)(
      'updates the v-model:viewMode to $expected when clicked',
      async ({ label, expected }) => {
        const { viewMode, user } = mountWithModels({
          viewMode: MEDIA_ASSET_VIEW_MODE.list,
        })
        await user.click(getButton(label))
        expect(viewMode.value).toBe(expected)
      },
    )
  })

  describe('view settings', () => {
    it('replaces the view-mode options and keeps the sort options', () => {
      mountWithModels({
        viewSettings: { layout: 'grid', cardSize: 'medium' },
        showSortOptions: true,
      })

      expect(screen.queryByRole('button', { name: KEYS.gridSmall })).toBeNull()
      expect(screen.queryByRole('button', { name: KEYS.grid })).toBeNull()
      expect(getButton(KEYS.newest)).toBeVisible()
    })

    it('changes the layout and keeps the card size', async () => {
      const { viewSettings, user } = mountWithModels({
        viewSettings: { layout: 'grid', cardSize: 'small' },
      })
      const listLayout = getButton(KEYS.list)

      await user.click(listLayout)
      expect(viewSettings.value).toEqual({ layout: 'list', cardSize: 'small' })

      await user.click(listLayout)
      expect(viewSettings.value).toEqual({ layout: 'list', cardSize: 'small' })

      await user.click(getButton(KEYS.gridLayout))
      expect(viewSettings.value).toEqual({ layout: 'grid', cardSize: 'small' })
    })

    it('steps through every card size and stops at both ends', async () => {
      const { viewSettings, user } = mountWithModels({
        viewSettings: { layout: 'grid', cardSize: 'small' },
      })
      const meter = screen.getByRole('meter')
      expect(getButton(KEYS.decreaseCardSize)).toBeDisabled()
      expect(meter).toHaveAttribute('aria-valuenow', '1')

      await user.click(getButton(KEYS.increaseCardSize))
      expect(viewSettings.value?.cardSize).toBe('medium')

      await user.click(getButton(KEYS.increaseCardSize))
      expect(viewSettings.value?.cardSize).toBe('large')
      expect(getButton(KEYS.increaseCardSize)).toBeDisabled()
      expect(meter).toHaveAttribute('aria-valuenow', '3')

      await user.click(getButton(KEYS.decreaseCardSize))
      expect(viewSettings.value?.cardSize).toBe('medium')
    })

    it('locks the card size in the list layout', () => {
      mountWithModels({ viewSettings: { layout: 'list', cardSize: 'medium' } })

      expect(getButton(KEYS.decreaseCardSize)).toBeDisabled()
      expect(getButton(KEYS.increaseCardSize)).toBeDisabled()
    })
  })

  describe('sort options (gated by showSortOptions)', () => {
    it('hides newest/oldest sort buttons when showSortOptions is false', () => {
      mountWithModels({ showSortOptions: false })
      expect(screen.queryByRole('button', { name: KEYS.newest })).toBeNull()
      expect(screen.queryByRole('button', { name: KEYS.oldest })).toBeNull()
    })

    it('shows date and name sort options when showSortOptions is true', () => {
      mountWithModels({ showSortOptions: true })
      expect(getButton(KEYS.newest)).toBeTruthy()
      expect(getButton(KEYS.oldest)).toBeTruthy()
      expect(getButton(KEYS.az)).toBeTruthy()
      expect(getButton(KEYS.za)).toBeTruthy()
    })

    it('hides longest/fastest options unless showGenerationTimeSort is also true', () => {
      mountWithModels({
        showSortOptions: true,
        showGenerationTimeSort: false,
      })
      expect(screen.queryByRole('button', { name: KEYS.longest })).toBeNull()
      expect(screen.queryByRole('button', { name: KEYS.fastest })).toBeNull()
    })

    it('shows generation-time options when both flags are true', () => {
      mountWithModels({
        showSortOptions: true,
        showGenerationTimeSort: true,
      })
      expect(getButton(KEYS.longest)).toBeTruthy()
      expect(getButton(KEYS.fastest)).toBeTruthy()
    })
  })

  describe('v-model:sortBy round-trip', () => {
    const cases: Array<{ key: keyof typeof KEYS; expected: SortBy }> = [
      { key: 'newest', expected: 'newest' },
      { key: 'oldest', expected: 'oldest' },
      { key: 'az', expected: 'az' },
      { key: 'za', expected: 'za' },
      { key: 'longest', expected: 'longest' },
      { key: 'fastest', expected: 'fastest' },
    ]

    for (const { key, expected } of cases) {
      it(`emits ${expected} when ${key} is clicked`, async () => {
        const { sortBy, user } = mountWithModels({
          sortBy: 'newest',
          showSortOptions: true,
          showGenerationTimeSort: true,
        })
        await user.click(getButton(KEYS[key]))
        expect(sortBy.value).toBe(expected)
      })
    }
  })
})
