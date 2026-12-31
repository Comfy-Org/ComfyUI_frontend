import type { Meta, StoryObj } from '@storybook/vue3-vite'

import { FREE_USE_VARIANTS } from '@/workbench/extensions/agent/experiments/freeUsePlacement'
import { toTurnId } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import {
  buildHistoryGroups,
  EMPTY_HISTORY_GROUPS,
} from '@/workbench/extensions/agent/utils/chatHistoryGroups'

import '@/workbench/extensions/agent/agentPanel.css'

import AgentPanel from './AgentPanel.vue'

const meta: Meta<typeof AgentPanel> = {
  title: 'Agent/AgentPanel',
  component: AgentPanel,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
  args: {
    entries: [],
    historyGroups: EMPTY_HISTORY_GROUPS,
    userName: 'Comfy user',
    activeTab: { path: 'workflows/portrait.json', name: 'portrait' },
  },
  argTypes: {
    freeUsePlacement: { control: 'select', options: FREE_USE_VARIANTS },
  },
  decorators: [
    () => ({
      template:
        '<div class="agent-scope bg-secondary h-screen w-100"><story /></div>',
    }),
  ],
}

export default meta
type Story = StoryObj<typeof meta>

export const PanelSpacing: Story = {
  name: 'T-26 / PM-670 / FE-1324 Panel spacing',
}

export const WithHistory: Story = {
  args: {
    sessionId: 'portrait',
    historyGroups: buildHistoryGroups({
      sessions: [
        {
          id: 'portrait',
          title: 'Portrait lighting',
          updatedAt: Date.now() - 4 * 60_000,
          titleSource: 'server',
          workflowId: 'wf-portrait',
        },
        {
          id: 'upscale',
          title: 'Upscale a product photo',
          updatedAt: Date.now() - 38 * 60_000,
          titleSource: 'server',
          workflowId: 'wf-product',
        },
      ],
      activeSessionId: 'portrait',
      currentWorkflowId: 'wf-portrait',
      workflowsById: new Map([
        ['wf-portrait', { name: 'Portrait retouch', isOpen: true }],
        ['wf-product', { name: 'Product shots', isOpen: false }],
      ]),
      fallbackWorkflowName: 'Untitled workflow',
    }),
  },
}

export const ChipStates: Story = {
  args: {
    selectionTags: [
      {
        id: '12',
        title: 'A selected node with a long descriptive title',
      },
    ],
    entries: [
      {
        id: toTurnId('chip-states'),
        role: 'user',
        text: 'Compare  with .',
        tags: ['A referenced node with a long descriptive title'],
        workflowReferences: [
          {
            id: 'available-workflow',
            name: 'Available portrait workflow with a long name',
            textOffset: 8,
          },
          {
            id: 'missing-workflow',
            name: 'Unavailable workflow',
            unavailable: true,
            textOffset: 14,
          },
        ],
      },
    ],
  },
}

export const FreeUseNoticeStates: Story = {
  name: 'Free-use notice terminal states',
  render: (args) => ({
    components: { AgentPanel },
    setup() {
      return { placements: FREE_USE_VARIANTS, args }
    },
    template: `
      <div class="flex h-screen gap-4 overflow-x-auto">
        <div v-for="placement in placements" :key="placement" class="shrink-0">
          <div class="px-2 py-1 text-xs text-muted-foreground">{{ placement }}</div>
          <div class="agent-scope bg-secondary h-full w-100">
            <AgentPanel v-bind="args" :free-use-placement="placement" />
          </div>
        </div>
      </div>
    `,
  }),
  decorators: [() => ({ template: '<story />' })],
}
