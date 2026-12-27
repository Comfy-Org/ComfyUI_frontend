import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { fn } from 'storybook/test'
import { ref } from 'vue'

import ImageCompare from './ImageCompare.vue'

const upscaleAfter = new URL(
  './__fixtures__/compare/alhambra-after.webp',
  import.meta.url,
).href
const upscaleBefore = new URL(
  './__fixtures__/compare/alhambra-before-quarter.webp',
  import.meta.url,
).href
const kontextAfter = new URL(
  './__fixtures__/compare/alhambra-kontext-graded.webp',
  import.meta.url,
).href

const meta = {
  title: 'Components/Media/ImageCompare',
  component: ImageCompare,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: {
    align: 'exact',
    position: 50,
    dividerLabel: 'Before and after divider',
    beforeLabel: 'Before',
    afterLabel: 'After',
    'onUpdate:position': fn(),
    onUnavailable: fn(),
  },
  argTypes: {
    align: { control: 'select', options: ['exact', 'cover'] },
  },
  decorators: [
    () => ({
      template: '<div class="bg-secondary w-100 p-4"><story /></div>',
    }),
  ],
  render: (args) => ({
    components: { ImageCompare },
    setup() {
      return { args, position: ref(args.position) }
    },
    template: '<ImageCompare v-bind="args" v-model:position="position" />',
  }),
} satisfies Meta<typeof ImageCompare>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: 'Upscale (exact)',
  parameters: {
    docs: {
      description: {
        story:
          'After is a real photo (CC0, Alhambra) at native resolution; Before is the same photo downscaled 4×, a stand-in for the low-resolution input an upscale starts from.',
      },
    },
  },
  args: {
    afterUrl: upscaleAfter,
    beforeUrl: upscaleBefore,
    afterAlt: 'Upscaled Alhambra courtyard',
  },
}

export const KontextCover: Story = {
  name: 'Kontext edit (cover: centre-cropped)',
  parameters: {
    docs: {
      description: {
        story:
          'Before is the full photo; After is its centre square, colour-graded, standing in for a Kontext edit that centre-crops. Before is drawn with centred object-fit: cover so the two line up.',
      },
    },
  },
  args: {
    afterUrl: kontextAfter,
    beforeUrl: upscaleAfter,
    align: 'cover',
    afterAlt: 'Color-graded Alhambra courtyard',
  },
}

export const NarrowChat: Story = {
  name: 'Narrow chat width',
  args: Default.args,
  decorators: [
    () => ({
      template: '<div class="bg-secondary w-60 p-2"><story /></div>',
    }),
  ],
}

export const InGrid: Story = {
  name: 'Grid cell',
  args: { ...KontextCover.args, maxHeight: '100cqh' },
  decorators: [
    () => ({
      template:
        '<div class="bg-secondary grid w-100 grid-cols-2 gap-1 p-4"><div class="@container-size flex aspect-square items-center justify-center overflow-hidden rounded-lg bg-accent"><story /></div><div class="aspect-square rounded-lg bg-accent" /></div>',
    }),
  ],
}
