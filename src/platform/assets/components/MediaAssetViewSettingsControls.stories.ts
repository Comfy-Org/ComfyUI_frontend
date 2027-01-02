import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { ref, watch } from 'vue'

import MediaAssetViewSettingsControls from './MediaAssetViewSettingsControls.vue'

const meta: Meta<typeof MediaAssetViewSettingsControls> = {
  title: 'Platform/Assets/MediaAssetViewSettingsControls',
  component: MediaAssetViewSettingsControls,
  args: { modelValue: { layout: 'grid', cardSize: 'medium' } },
  render: (args) => ({
    components: { MediaAssetViewSettingsControls },
    setup() {
      const settings = ref(args.modelValue)
      watch(
        () => args.modelValue,
        (next) => (settings.value = next),
      )
      return { settings }
    },
    template: `
      <div class="w-fit rounded-lg border border-border/50 bg-background p-2">
        <MediaAssetViewSettingsControls v-model="settings" />
      </div>
    `,
  }),
}

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
