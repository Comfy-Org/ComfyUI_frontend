import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { fn } from 'storybook/test'

import StartScreenChips from './StartScreenChips.vue'

const meta: Meta<typeof StartScreenChips> = {
  title: 'NewTabStart/StartScreenChips',
  component: StartScreenChips,
  tags: ['autodocs'],
  args: {
    composing: false,
    showAsk: true,
    onTemplates: fn(),
    onOpenFile: fn(),
    onAddNode: fn(),
    onAsk: fn()
  }
}

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}
