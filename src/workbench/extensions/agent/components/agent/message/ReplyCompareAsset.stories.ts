import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { fn } from 'storybook/test'

import '@/workbench/extensions/agent/agentPanel.css'

import upscaleAfter from './__fixtures__/compare/alhambra-after.webp'
import upscaleBefore from './__fixtures__/compare/alhambra-before-quarter.webp'
import kontextAfter from './__fixtures__/compare/alhambra-kontext-graded.webp'

import ReplyCompareAsset from './ReplyCompareAsset.vue'

const meta: Meta<typeof ReplyCompareAsset> = {
  title: 'Agent/ReplyCompareAsset',
  component: ReplyCompareAsset,
  parameters: { layout: 'padded' },
  args: {
    multi: false,
    'onUpdate:position': fn(),
    onInspect: fn(),
    onOpen: fn(),
    onUnavailable: fn()
  },
  argTypes: {
    align: { control: 'select', options: ['exact', 'cover'] }
  },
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
  parameters: {
    docs: {
      description: {
        story:
          'After is a real photo (CC0, Alhambra) at native resolution; Before is the same photo downscaled 4×, a stand-in for the low-resolution input an upscale starts from.'
      }
    }
  },
  args: {
    asset: {
      url: upscaleAfter,
      filename: 'alhambra_upscaled_00001_.png',
      kind: 'image'
    },
    beforeUrl: upscaleBefore,
    align: 'exact'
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
    asset: { url: kontextAfter, filename: 'kontext_00001_.png', kind: 'image' },
    beforeUrl: upscaleAfter,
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
