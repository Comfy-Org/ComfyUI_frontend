import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { ref } from 'vue'

import MediaAssetSettingsMenu from './MediaAssetSettingsMenu.vue'
import type { SortBy } from './MediaAssetSettingsMenu.vue'
import type {
  MediaAssetViewMode,
  MediaAssetViewSettings,
} from './mediaAssetViewOptions'

const meta: Meta<typeof MediaAssetSettingsMenu> = {
  title: 'Platform/Assets/MediaAssetSettingsMenu',
  component: MediaAssetSettingsMenu,
  args: { showSortOptions: true, viewMode: 'grid', sortBy: 'newest' },
  render: (args) => ({
    components: { MediaAssetSettingsMenu },
    setup() {
      return {
        args,
        viewMode: ref<MediaAssetViewMode>(args.viewMode),
        viewSettings: ref<MediaAssetViewSettings | undefined>(
          args.viewSettings,
        ),
        sortBy: ref<SortBy>(args.sortBy),
      }
    },
    template: `
      <div class="w-fit rounded-lg border border-border/50 bg-background p-2">
        <MediaAssetSettingsMenu
          v-bind="args"
          v-model:view-mode="viewMode"
          v-model:view-settings="viewSettings"
          v-model:sort-by="sortBy"
        />
      </div>
    `,
  }),
}

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const GridSettings: Story = {
  args: { viewSettings: { layout: 'grid', cardSize: 'medium' } },
}

export const ListSettings: Story = {
  args: { viewSettings: { layout: 'list', cardSize: 'medium' } },
}
