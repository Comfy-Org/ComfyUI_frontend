import type { Meta, StoryObj } from '@storybook/vue3-vite'

import PromptCompositionPrototype from './PromptCompositionPrototype.vue'

const meta: Meta<typeof PromptCompositionPrototype> = {
  title: 'Components/Input/PromptCompositionPrototype',
  component: PromptCompositionPrototype,
  tags: ['autodocs'],
  parameters: { layout: 'padded' },
  args: {
    readOnly: false,
    initialText:
      'A studio photograph of [[subject]], [[lighting]].\nKeep the brand palette and leave room for the headline.',
    initialVariables: [
      {
        id: 'subject',
        label: 'Product',
        source: 'graph',
        values: ['a ceramic cup', 'a glass vase', 'a linen tote'],
        mode: 'hold'
      },
      {
        id: 'lighting',
        label: 'Lighting',
        source: 'snapshot',
        values: ['soft window light', 'warm evening light'],
        mode: 'hold'
      }
    ]
  }
}

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
