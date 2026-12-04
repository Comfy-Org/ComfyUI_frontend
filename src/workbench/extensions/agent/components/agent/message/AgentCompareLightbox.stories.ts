import type { Meta, StoryObj } from '@storybook/vue3-vite'

import '@/workbench/extensions/agent/agentPanel.css'

import AgentCompareLightbox from './AgentCompareLightbox.vue'
import {
  kontextAfter,
  kontextBefore,
  upscaleAfter,
  upscaleBefore
} from './compareStoryImages'

const meta: Meta<typeof AgentCompareLightbox> = {
  title: 'Agent/AgentCompareLightbox',
  component: AgentCompareLightbox,
  parameters: { layout: 'fullscreen' },
  args: { open: true, position: 50 }
}

export default meta
type Story = StoryObj<typeof meta>

export const UpscaleExact: Story = {
  name: 'Upscale (exact)',
  args: {
    afterUrl: upscaleAfter,
    beforeUrl: upscaleBefore,
    align: 'exact',
    name: 'upscaled_00001_.png'
  }
}

export const KontextCover: Story = {
  name: 'Kontext edit (cover: centre-cropped)',
  args: {
    afterUrl: kontextAfter,
    beforeUrl: kontextBefore,
    align: 'cover',
    name: 'kontext_00001_.png'
  }
}
