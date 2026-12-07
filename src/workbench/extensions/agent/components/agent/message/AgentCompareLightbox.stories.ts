import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { fn } from 'storybook/test'

import '@/workbench/extensions/agent/agentPanel.css'

import upscaleAfter from './__fixtures__/compare/alhambra-after.webp'
import upscaleBefore from './__fixtures__/compare/alhambra-before-quarter.webp'
import kontextAfter from './__fixtures__/compare/alhambra-kontext-graded.webp'

import AgentCompareLightbox from './AgentCompareLightbox.vue'

const meta: Meta<typeof AgentCompareLightbox> = {
  title: 'Agent/AgentCompareLightbox',
  component: AgentCompareLightbox,
  parameters: { layout: 'fullscreen' },
  args: {
    open: true,
    position: 50,
    'onUpdate:open': fn(),
    'onUpdate:position': fn(),
    onUnavailable: fn()
  },
  argTypes: {
    align: { control: 'select', options: ['exact', 'cover'] }
  }
}

export default meta
type Story = StoryObj<typeof meta>

export const UpscaleExact: Story = {
  name: 'Upscale (exact)',
  parameters: {
    docs: {
      description: {
        story:
          'After is a real photo (CC0, Alhambra) at native resolution; Before is the same photo downscaled 4×, a stand-in for the low-resolution input an upscale starts from.'
      }
    }
  },
  args: {
    afterUrl: upscaleAfter,
    beforeUrl: upscaleBefore,
    align: 'exact',
    name: 'alhambra_upscaled_00001_.png'
  }
}

export const KontextCover: Story = {
  name: 'Kontext edit (cover: centre-cropped)',
  parameters: {
    docs: {
      description: {
        story:
          'Before is the full photo; After is its centre square, colour-graded, standing in for a Kontext edit that centre-crops. Before is drawn with centred object-fit: cover so the two line up.'
      }
    }
  },
  args: {
    afterUrl: kontextAfter,
    beforeUrl: upscaleAfter,
    align: 'cover',
    name: 'kontext_00001_.png'
  }
}
