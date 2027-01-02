import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { fn } from 'storybook/test'

import '@/workbench/extensions/agent/agentPanel.css'

import AgentSyncRetryAlert from './AgentSyncRetryAlert.vue'

const meta: Meta<typeof AgentSyncRetryAlert> = {
  title: 'Agent/AgentSyncRetryAlert',
  component: AgentSyncRetryAlert,
  tags: ['autodocs'],
  parameters: { layout: 'centered' },
  globals: { theme: 'dark' },
  args: {
    visible: true,
    onRetry: fn(),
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

export const Default: Story = {}
