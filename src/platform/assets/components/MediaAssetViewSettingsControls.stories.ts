import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { toRefs } from 'vue'

import MediaAssetViewSettingsControls from './MediaAssetViewSettingsControls.vue'

const meta: Meta<typeof MediaAssetViewSettingsControls> = {
  title: 'Platform/Assets/MediaAssetViewSettingsControls',
  component: MediaAssetViewSettingsControls,
  args: { modelValue: { layout: 'grid', cardSize: 'medium' } },
  render: (args) => ({
    components: { MediaAssetViewSettingsControls },
    setup() {
      return toRefs(args)
    },
    template: `
      <div class="w-fit rounded-lg border border-border/50 bg-background p-2">
        <MediaAssetViewSettingsControls v-model="modelValue" />
      </div>
    `,
  }),
}

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
