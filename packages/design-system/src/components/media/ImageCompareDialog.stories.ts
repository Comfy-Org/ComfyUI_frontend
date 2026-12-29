import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { fn } from 'storybook/test'
import { ref } from 'vue'

import ImageCompareDialog from './ImageCompareDialog.vue'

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
  title: 'Components/Media/ImageCompareDialog',
  component: ImageCompareDialog,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
  args: {
    open: true,
    position: 50,
    align: 'exact',
    title: 'Before and after',
    description: 'Drag the divider to compare the images.',
    dividerLabel: 'Before and after divider',
    beforeLabel: 'Before',
    afterLabel: 'After',
    closeLabel: 'Close',
    'onUpdate:open': fn(),
    'onUpdate:position': fn(),
    onUnavailable: fn(),
  },
  argTypes: {
    align: { control: 'select', options: ['exact', 'cover'] },
  },
  render: (args) => ({
    components: { ImageCompareDialog },
    setup() {
      return { args, open: ref(args.open), position: ref(args.position) }
    },
    template:
      '<ImageCompareDialog v-bind="args" v-model:open="open" v-model:position="position" />',
  }),
} satisfies Meta<typeof ImageCompareDialog>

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
