import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { i18n } from '@/i18n'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { ask, resetChats } from '@/workbench/extensions/agent/proto/des1270'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import AgentPanel from './AgentPanel.vue'
import { setupInlinePromptEditorDom } from './composer/inlinePromptEditorTestSetup'

setupInlinePromptEditorDom()

vi.mock(import('@/composables/auth/useCurrentUser'))

const tabA = fromPartial<ReturnType<typeof useWorkflowStore>['activeWorkflow']>(
  {
    path: 'workflows/a.json',
    activeState: { id: 'doc-a' }
  }
)
const tabB = fromPartial<ReturnType<typeof useWorkflowStore>['activeWorkflow']>(
  {
    path: 'workflows/b.json',
    activeState: { id: 'doc-b' }
  }
)

function mountHistory() {
  useAgentPanelStore().view = {
    screen: 'history',
    previousThreadId: null,
    selection: { status: 'idle' }
  }
  return render(AgentPanel, {
    props: {
      entries: [],
      historyGroups: { current: [], today: [], yesterday: [], earlier: [] }
    },
    global: {
      plugins: [i18n],
      directives: { tooltip: {} },
      stubs: { WorkflowSelectorChip: true, Composer: true }
    }
  })
}

const rowNodes = () =>
  screen
    .queryAllByTestId('chat-history-node')
    .map((el) => el.textContent.trim())

describe('AgentPanel history of canvas chats', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetChats()
    ask('doc:doc-a', ['1'], ['KSampler'], 'Why blurry in A?')
    ask('doc:doc-b', ['1'], ['Load Checkpoint'], 'Swap checkpoint in B')
  })

  it("lists only the active tab's canvas chats", () => {
    useWorkflowStore().activeWorkflow = tabA
    mountHistory()

    expect(rowNodes()).toEqual(['KSampler'])
  })

  it('swaps the canvas chats when the active tab changes', async () => {
    useWorkflowStore().activeWorkflow = tabA
    mountHistory()
    expect(rowNodes()).toEqual(['KSampler'])

    useWorkflowStore().activeWorkflow = tabB
    await nextTick()

    expect(rowNodes()).toEqual(['Load Checkpoint'])
  })
})
