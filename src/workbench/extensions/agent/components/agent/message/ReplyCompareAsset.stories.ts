import type { Meta, StoryObj } from '@storybook/vue3-vite'

import '@/workbench/extensions/agent/agentPanel.css'

import {
  kontextAfter,
  kontextBefore,
  upscaleAfter,
  upscaleBefore
} from './compareStoryImages'
import ReplyCompareAsset from './ReplyCompareAsset.vue'

const meta: Meta<typeof ReplyCompareAsset> = {
  title: 'Agent/ReplyCompareAsset',
  component: ReplyCompareAsset,
  parameters: { layout: 'padded' },
  args: { multi: false },
  decorators: [
    () => ({
      template:
        '<div class="agent-scope bg-secondary w-100 p-4"><story /></div>'
    })
  ]
}

export default meta
type Story = StoryObj<typeof meta>

export const UpscaleExact: Story = {
  name: 'Upscale (exact)',
  args: {
    asset: {
      url: upscaleAfter,
      filename: 'upscaled_00001_.png',
      kind: 'image'
    },
    beforeUrl: upscaleBefore,
    align: 'exact'
  }
}

export const KontextCover: Story = {
  name: 'Kontext edit (cover: centre-cropped)',
  args: {
    asset: { url: kontextAfter, filename: 'kontext_00001_.png', kind: 'image' },
    beforeUrl: kontextBefore,
    align: 'cover'
  }
}

export const NarrowChat: Story = {
  name: 'Narrow chat width',
  args: UpscaleExact.args,
  decorators: [
    () => ({
      template: '<div class="agent-scope bg-secondary w-60 p-2"><story /></div>'
    })
  ]
}

export const InGrid: Story = {
  name: 'Grid cell (multi)',
  args: { ...KontextCover.args, multi: true },
  decorators: [
    () => ({
      template:
        '<div class="agent-scope bg-secondary grid w-100 grid-cols-2 gap-1 p-4"><story /><div class="aspect-square rounded-lg bg-accent" /></div>'
    })
  ]
}
