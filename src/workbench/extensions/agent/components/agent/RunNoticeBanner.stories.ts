import type { Meta, StoryObj } from '@storybook/vue3-vite'

import '@/workbench/extensions/agent/agentPanel.css'

import RunNoticeBanner from './RunNoticeBanner.vue'

const DISMISSED_STORAGE_KEY = 'Comfy.AgentPanel.runNoticeDismissed'

function withFreshDismissal() {
  localStorage.removeItem(DISMISSED_STORAGE_KEY)
  return {
    template:
      '<div class="agent-scope w-[388px] bg-secondary p-4"><story /></div>',
  }
}

const meta: Meta<typeof RunNoticeBanner> = {
  title: 'Agent/RunNoticeBanner',
  component: RunNoticeBanner,
  tags: ['autodocs'],
  args: { genericNoticeReady: true },
  parameters: { layout: 'centered' },
  globals: { theme: 'dark' },
  decorators: [withFreshDismissal],
}

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {}

export const Expanded: Story = {
  args: { expanded: true },
}

export const Unavailable: Story = {
  args: { context: 'unavailable' },
}

export const DefaultLight: Story = {
  globals: { theme: 'light' },
}
