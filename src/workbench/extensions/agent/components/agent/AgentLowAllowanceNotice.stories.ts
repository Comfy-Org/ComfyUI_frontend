import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { fn } from 'storybook/test'

import '@/workbench/extensions/agent/agentPanel.css'

import AgentLowAllowanceNotice from './AgentLowAllowanceNotice.vue'

const meta: Meta<typeof AgentLowAllowanceNotice> = {
  title: 'Agent/AgentLowAllowanceNotice',
  component: AgentLowAllowanceNotice,
  tags: ['autodocs'],
  parameters: { layout: 'centered' },
  globals: { theme: 'dark' },
  args: {
    visible: true,
    remediation: 'addCredits',
    onAction: fn(),
    onDismiss: fn(),
    onShown: fn(),
  },
  decorators: [
    () => ({
      template:
        '<div class="agent-scope w-[388px] bg-background"><story /></div>',
    }),
  ],
}

export default meta
type Story = StoryObj<typeof meta>

/** Owner who can top up: warning plus Add credits. */
export const Owner: Story = {}

/** Member who cannot pay: warning only, no top-up button. */
export const Member: Story = { args: { remediation: undefined } }

export const OwnerLight: Story = { globals: { theme: 'light' } }
