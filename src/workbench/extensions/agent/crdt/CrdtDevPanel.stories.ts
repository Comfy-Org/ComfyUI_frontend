import type { Meta, StoryObj } from '@storybook/vue3-vite'

import type { AgentCrdtStatus } from './agentCrdtStatus'
import CrdtDevPanel from './CrdtDevPanel.vue'

const status: AgentCrdtStatus = {
  enabled: true,
  connected: true,
  canvasMayBeStale: false,
  canvasStaleCause: null,
  terminal: null,
  workflowId: 'workflow-debug-42',
  updatesApplied: 17,
  lastFrameType: 'doc_update',
  outcomes: {
    received: 20,
    applied: 17,
    appliedLive: 17,
    skipped: 2,
    errored: 0,
    gap: 1,
    reset: 0,
    dropped: 0,
  },
}

const meta = {
  title: 'Workbench/Agent/CRDT Debug Panel',
  component: CrdtDevPanel,
  tags: ['autodocs'],
  args: { status },
  decorators: [
    () => ({
      template:
        '<div class="flex h-[720px] w-[420px] flex-col justify-end bg-background py-4"><story /></div>',
    }),
  ],
} satisfies Meta<typeof CrdtDevPanel>

export default meta
type Story = StoryObj<typeof meta>

function withPanelPreferences(open: boolean) {
  return () => {
    const keys = [
      'Comfy.Agent.CrdtDevPanel.open',
      'Comfy.Agent.CrdtDevPanel.hidden',
      'Comfy.Agent.CrdtDevPanel.note',
    ]
    const previous = keys.map((key) => localStorage.getItem(key))
    localStorage.setItem(keys[0], String(open))
    localStorage.setItem(keys[1], 'false')
    return () => {
      keys.forEach((key, index) => {
        const value = previous[index]
        if (value === null) localStorage.removeItem(key)
        else localStorage.setItem(key, value)
      })
    }
  }
}

export const Open: Story = { beforeEach: withPanelPreferences(true) }

export const Collapsed: Story = { beforeEach: withPanelPreferences(false) }
