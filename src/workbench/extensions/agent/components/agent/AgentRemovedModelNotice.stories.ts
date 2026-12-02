import type { Meta, StoryObj } from '@storybook/vue3-vite'

import '@/workbench/extensions/agent/agentPanel.css'

import AgentRemovedModelNotice from './AgentRemovedModelNotice.vue'

const meta: Meta<typeof AgentRemovedModelNotice> = {
  title: 'Agent/AgentRemovedModelNotice',
  component: AgentRemovedModelNotice,
  tags: ['autodocs'],
  parameters: { layout: 'centered' },
  globals: { theme: 'dark' },
  decorators: [
    () => ({
      template:
        '<div class="agent-scope w-[388px] bg-background p-4"><story /></div>'
    })
  ]
}

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const Light: Story = {
  globals: { theme: 'light' }
}

export const InlineAfterReply: Story = {
  render: () => ({
    components: { AgentRemovedModelNotice },
    template: `
      <div class="flex flex-col gap-4">
        <p class="my-0 text-sm text-foreground">
          I warmed the color grade and added a soft shadow under the bottle.
        </p>
        <AgentRemovedModelNotice />
      </div>
    `
  })
}
