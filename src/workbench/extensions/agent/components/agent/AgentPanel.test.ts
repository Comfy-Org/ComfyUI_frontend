import userEvent from '@testing-library/user-event'
import { render, screen, waitFor, within } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'

import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'

// The node preview constructs its observer at import time; jsdom omits this API.
vi.hoisted(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

const distribution = vi.hoisted(() => ({ isCloud: false }))

vi.mock(import('firebase/auth'))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
}))

import { i18n } from '@/i18n'
import {
  getAccountStorageScope,
  StorageKeys,
} from '@/platform/workflow/persistence/base/storageKeys'
import { toTurnId } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import type { ConversationEntry } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import type { ComposerAttachment } from '@/workbench/extensions/agent/types/composerAttachment'
import type { WorkflowReference } from '@/workbench/extensions/agent/types/workflowReference'
import type { AgentStarterPromptAttribution } from '@/workbench/extensions/agent/utils/starterPrompts'

import AgentPanel from './AgentPanel.vue'
import { setupInlinePromptEditorDom } from './composer/inlinePromptEditorTestSetup'

setupInlinePromptEditorDom()

vi.mock(import('@/platform/auth/composables/useCurrentUser'))

function createHistoryGroups() {
  return {
    recent: [],
    workflows: [],
  }
}

function mountHistory(
  selectHistory: (id: string, isCurrent: () => boolean) => Promise<boolean>,
) {
  const sessions = [
    {
      id: 'first',
      title: 'First chat',
      updatedAt: 1,
      titleSource: 'server' as const,
    },
    {
      id: 'second',
      title: 'Second chat',
      updatedAt: 2,
      titleSource: 'server' as const,
    },
    {
      id: 'previous',
      title: 'Previous chat',
      updatedAt: 3,
      titleSource: 'server' as const,
    },
  ]
  const items = sessions.map((session) => ({
    session,
    workflowName: 'Untitled workflow',
    isCurrent: session.id === 'previous',
  }))
  return render(AgentPanel, {
    props: {
      entries: [],
      sessionId: 'previous',
      historyGroups: {
        recent: items,
        workflows: [
          {
            key: '__unassigned__',
            workflowName: 'Untitled workflow',
            isOpen: false,
            isCurrent: false,
            items,
          },
        ],
      },
      selectHistory,
    },
    global: { plugins: [i18n], stubs: { Composer: true, EmptyState: true } },
  })
}

function mountTargetlessPanel() {
  const pinia = getActivePinia()
  assert.exists(pinia)
  return render(AgentPanel, {
    props: {
      entries: [],
      historyGroups: createHistoryGroups(),
      workflowDetached: true,
    },
    global: {
      plugins: [pinia, i18n],
      directives: { tooltip: {} },
    },
  })
}

const chatHistoryStub = defineComponent({
  emits: ['back', 'select', 'delete', 'copyMarkdown', 'rename'],
  template: `
    <div data-testid="chat-history">
      <button type="button" @click="$emit('back')">Back to chat</button>
      <button type="button" @click="$emit('select', 'history-1')">Open saved chat</button>
      <button type="button" @click="$emit('delete', 'history-1')">Delete saved chat</button>
      <button type="button" @click="$emit('copyMarkdown', 'history-1')">Copy saved chat</button>
      <button type="button" @click="$emit('rename', 'history-1', 'Renamed saved chat')">Rename saved chat</button>
    </div>
  `,
})

type AddAttachmentArgs = [attachment: ComposerAttachment]
type UpdateAttachmentArgs = [id: string, patch: Partial<ComposerAttachment>]
type RemoveAttachmentArgs = [id: string]
type InsertArgs = [text: string, prompt?: AgentStarterPromptAttribution]
type ReplaceDraftArgs = [text: string]

const attachmentCalls: {
  add: AddAttachmentArgs[]
  update: UpdateAttachmentArgs[]
  remove: RemoveAttachmentArgs[]
} = {
  add: [],
  update: [],
  remove: [],
}

const draftCalls: {
  insert: InsertArgs[]
  replaceDraft: ReplaceDraftArgs[]
} = {
  insert: [],
  replaceDraft: [],
}

const suggestedPrompt = 'Generate a yellow duck with a hockey mask'
const suggestedPromptAttribution: AgentStarterPromptAttribution = {
  promptId: 'slot_1',
  promptIndex: 0,
  promptCount: 5,
  visiblePromptCount: 5,
  promptTextHash: 'a62d17a3',
  locale: 'en',
}
const editedPrompt = 'Generate a yellow duck at sunrise'

const attachment: ComposerAttachment = {
  id: 'attachment-1',
  name: 'workflow.png',
  ref: 'input/workflow.png',
}

const attachmentDelegationHarness = defineComponent({
  components: { AgentPanel },
  setup() {
    const panel = ref<InstanceType<typeof AgentPanel>>()

    function addAttachment(): void {
      panel.value?.addAttachment(attachment)
    }

    function updateAttachment(): void {
      panel.value?.updateAttachment(attachment.id, { uploading: false })
    }

    function removeAttachment(): void {
      panel.value?.removeAttachment(attachment.id)
    }

    return {
      addAttachment,
      historyGroups: createHistoryGroups(),
      panel,
      removeAttachment,
      updateAttachment,
    }
  },
  template: `
    <AgentPanel ref="panel" :entries="[]" :history-groups="historyGroups" />
    <button type="button" @click="addAttachment">Add attachment</button>
    <button type="button" @click="updateAttachment">Update attachment</button>
    <button type="button" @click="removeAttachment">Remove attachment</button>
  `,
})

const eventComposerStub = defineComponent({
  emits: [
    'send',
    'stop',
    'attach',
    'openAssets',
    'selectNodes',
    'removeTag',
    'mentionPick',
  ],
  setup(_, { expose }) {
    expose({
      insert: (...args: InsertArgs) => {
        draftCalls.insert.push(args)
      },
      replaceDraft: (...args: ReplaceDraftArgs) => {
        draftCalls.replaceDraft.push(args)
      },
      addAttachment: (...args: AddAttachmentArgs) => {
        attachmentCalls.add.push(args)
      },
      updateAttachment: (...args: UpdateAttachmentArgs) => {
        attachmentCalls.update.push(args)
      },
      removeAttachment: (...args: RemoveAttachmentArgs) => {
        attachmentCalls.remove.push(args)
      },
    })
  },
  template: `
    <div>
      <slot name="header" />
      <button type="button" @click="$emit('send', 'Forwarded prompt', [])">Composer send</button>
      <button type="button" @click="$emit('stop')">Composer stop</button>
      <button type="button" @click="$emit('attach')">Composer attach</button>
      <button type="button" @click="$emit('openAssets')">Composer assets</button>
      <button type="button" @click="$emit('selectNodes')">Composer select nodes</button>
      <button type="button" @click="$emit('removeTag', 'tag-1')">Composer remove tag</button>
      <button type="button" @click="$emit('mentionPick', { id: 'node-1', title: 'KSampler' })">Composer mention</button>
    </div>
  `,
})

const eventEmptyStateStub = defineComponent({
  emits: ['insert'],
  setup() {
    return { suggestedPromptAttribution }
  },
  template: `
    <div>
      <button type="button" @click="$emit('insert', '${suggestedPrompt}', suggestedPromptAttribution)">Empty state suggestion</button>
    </div>
  `,
})

const eventConversationViewStub = defineComponent({
  emits: ['editPrompt'],
  template: `
    <div>
      <button type="button" @click="$emit('editPrompt', '${editedPrompt}')">Conversation edit prompt</button>
    </div>
  `,
})

const eventPanelHeaderStub = defineComponent({
  emits: ['newChat', 'toggleSize', 'close'],
  template: `
    <header>
      <button type="button" @click="$emit('newChat')">Header new chat</button>
      <button type="button" @click="$emit('toggleSize')">Header toggle size</button>
      <button type="button" @click="$emit('close')">Header close</button>
    </header>
  `,
})

describe('AgentPanel', () => {
  beforeEach(() => {
    distribution.isCloud = false
    vi.useRealTimers()
    localStorage.clear()
    attachmentCalls.add.length = 0
    attachmentCalls.update.length = 0
    attachmentCalls.remove.length = 0
    draftCalls.insert.length = 0
    draftCalls.replaceDraft.length = 0
  })

  it('locks immediately but only shows the conversation veil for a slow opening', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    const { rerender } = render(AgentPanel, {
      props: {
        entries: [],
        historyGroups: createHistoryGroups(),
        openingWorkflowName: 'portrait',
      },
      global: { plugins: [i18n], stubs: { Composer: true, EmptyState: true } },
    })

    expect(screen.getByTestId('agent-panel-footer')).toHaveAttribute('inert')
    expect(screen.queryByRole('status')).toBeNull()
    await vi.advanceTimersByTimeAsync(100)
    await rerender({ openingWorkflowName: undefined })
    await vi.advanceTimersByTimeAsync(20)

    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByTestId('agent-panel-footer')).not.toHaveAttribute(
      'inert',
    )

    await rerender({ openingWorkflowName: 'portrait' })
    await vi.advanceTimersByTimeAsync(119)
    expect(screen.queryByRole('status')).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    expect(
      screen.getByRole('status', {
        name: i18n.global.t('agent.openingWorkflowChat', {
          workflowName: 'portrait',
        }),
      }),
    ).toBeVisible()

    await rerender({ openingWorkflowName: undefined })
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByTestId('agent-panel-footer')).not.toHaveAttribute(
      'inert',
    )
  })

  describe('landing state for the visible workflow', () => {
    function mountLanding(props: Record<string, unknown> = {}) {
      return render(AgentPanel, {
        props: {
          entries: [],
          historyGroups: createHistoryGroups(),
          landing: { workflowName: 'portrait', status: 'loading' as const },
          ...props,
        },
        global: { plugins: [i18n], stubs: { Composer: true } },
      })
    }

    it('hides starter prompts while loading or failed, keeps the composer usable, and emits retryLanding', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
      const { emitted, rerender } = mountLanding()

      expect(screen.queryByTestId('suggested-prompts')).toBeNull()
      expect(screen.getByTestId('agent-panel-footer')).not.toHaveAttribute(
        'inert',
      )

      await vi.advanceTimersByTimeAsync(120)
      expect(
        screen.getByRole('status', {
          name: i18n.global.t('agent.loadingWorkflowChats', {
            workflowName: 'portrait',
          }),
        }),
      ).toBeVisible()

      await rerender({
        landing: { workflowName: 'portrait', status: 'failed' as const },
      })
      expect(screen.queryByTestId('suggested-prompts')).toBeNull()
      expect(screen.getByTestId('agent-panel-footer')).not.toHaveAttribute(
        'inert',
      )

      vi.useRealTimers()
      await userEvent.click(
        screen.getByRole('button', {
          name: i18n.global.t('agent.retryFollowedChat', {
            workflowName: 'portrait',
          }),
        }),
      )

      expect(emitted('retryLanding')).toHaveLength(1)
    })

    it('shows only a loading state while the chat of the tab opens', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
      mountLanding({ landing: null, openingWorkflowName: 'portrait' })

      expect(screen.queryByTestId('suggested-prompts')).toBeNull()
      expect(screen.queryByTestId('workflow-chat-landing')).toBeNull()
      expect(screen.getByTestId('agent-panel-footer')).toHaveAttribute('inert')
      await vi.advanceTimersByTimeAsync(120)
      expect(
        screen.getByRole('status', {
          name: i18n.global.t('agent.openingWorkflowChat', {
            workflowName: 'portrait',
          }),
        }),
      ).toBeVisible()
    })
  })

  it('renders the winning static Cloud starter prompts', () => {
    distribution.isCloud = true
    render(AgentPanel, {
      props: {
        entries: [],
        historyGroups: createHistoryGroups(),
      },
      global: {
        plugins: [i18n],
      },
    })

    expect(
      screen.getByRole('button', {
        name: i18n.global.t('agent.suggestedPrompts.treatment.cloud.0'),
      }),
    ).toBeVisible()
  })

  it('shows a recoverable workflow sync failure and emits retry', async () => {
    const { emitted } = render(AgentPanel, {
      props: {
        entries: [],
        historyGroups: createHistoryGroups(),
        syncRetryAvailable: true,
      },
      global: {
        plugins: [i18n],
        stubs: { Composer: true, EmptyState: true, PanelHeader: true },
      },
    })

    expect(screen.getByRole('alert')).toHaveTextContent(
      i18n.global.t('agent.workflowSyncFailedTitle'),
    )

    await userEvent.click(
      screen.getByRole('button', {
        name: i18n.global.t('g.retry'),
      }),
    )

    expect(emitted('retrySync')).toHaveLength(1)
  })

  it('Esc in the history search clears the query, then leaves History', async () => {
    const user = userEvent.setup()
    const item = {
      session: {
        id: 'previous',
        title: 'Previous chat',
        updatedAt: 3,
        titleSource: 'server' as const,
      },
      workflowName: 'Untitled workflow',
      isCurrent: true,
    }
    const { emitted } = render(AgentPanel, {
      props: {
        entries: [],
        sessionId: 'previous',
        streaming: true,
        historyGroups: {
          recent: [item],
          workflows: [
            {
              key: '__unassigned__',
              workflowName: 'Untitled workflow',
              isOpen: false,
              isCurrent: false,
              items: [item],
            },
          ],
        },
      },
      global: { plugins: [i18n], stubs: { Composer: true, EmptyState: true } },
    })
    await user.click(screen.getByRole('button', { name: 'Show chat history' }))
    const field = screen.getByRole('combobox', { name: 'Search chat history' })
    await user.type(field, 'prev')

    await user.keyboard('{Escape}')
    expect(field).toHaveValue('')
    expect(screen.getByRole('heading', { name: 'Chat history' })).toBeVisible()
    expect(emitted('stop')).toBeUndefined()

    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(
        screen.queryByRole('heading', { name: 'Chat history' }),
      ).toBeNull(),
    )
    expect(emitted('stop')).toBeUndefined()
  })

  it('keeps a failed opening in history and lets the user retry that row', async () => {
    const select = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
    mountHistory(select)
    await userEvent.click(
      screen.getByRole('button', { name: 'Show chat history' }),
    )
    const recent = within(screen.getByRole('region', { name: 'Recent' }))
    await userEvent.click(recent.getByRole('button', { name: 'First chat' }))

    expect(await recent.findByRole('alert')).toHaveTextContent(
      i18n.global.t('agent.historyOpenFailed'),
    )
    expect(screen.getByRole('heading', { name: 'Chat history' })).toBeVisible()
    await userEvent.click(recent.getByRole('button', { name: 'First chat' }))

    await waitFor(() =>
      expect(
        screen.queryByRole('heading', { name: 'Chat history' }),
      ).toBeNull(),
    )
    expect(
      screen.getByRole('button', { name: 'Show chat history' }),
    ).toBeVisible()
  })

  it('leaves history on Back even when reopening the previous chat keeps failing', async () => {
    const select = vi.fn().mockResolvedValue(false)
    mountHistory(select)
    await userEvent.click(
      screen.getByRole('button', { name: 'Show chat history' }),
    )
    const recent = within(screen.getByRole('region', { name: 'Recent' }))
    await userEvent.click(recent.getByRole('button', { name: 'First chat' }))
    expect(await recent.findByRole('alert')).toHaveTextContent(
      i18n.global.t('agent.historyOpenFailed'),
    )

    await userEvent.click(
      screen.getByRole('button', { name: 'Back to previous chat' }),
    )

    await waitFor(() =>
      expect(
        screen.queryByRole('heading', { name: 'Chat history' }),
      ).toBeNull(),
    )
    expect(select.mock.calls.map(([id]) => id)).toEqual(['first', 'previous'])
    expect(
      screen.getByRole('button', { name: 'Show chat history' }),
    ).toBeVisible()
  })

  it.for([true, false])(
    'ignores an older opening that resolves to %s',
    async (result) => {
      let finishFirst = (_ready: boolean) => {}
      const first = new Promise<boolean>((resolve) => {
        finishFirst = resolve
      })
      let finishSecond = (_ready: boolean) => {}
      const second = new Promise<boolean>((resolve) => {
        finishSecond = resolve
      })
      const select = vi
        .fn()
        .mockReturnValueOnce(first)
        .mockReturnValueOnce(second)
      mountHistory(select)
      await userEvent.click(
        screen.getByRole('button', { name: 'Show chat history' }),
      )
      const recent = within(screen.getByRole('region', { name: 'Recent' }))
      await userEvent.click(recent.getByRole('button', { name: 'First chat' }))
      expect(recent.getByRole('button', { name: 'First chat' })).toBeDisabled()
      await userEvent.click(recent.getByRole('button', { name: 'Second chat' }))
      finishFirst(result)
      await first
      await nextTick()

      expect(
        recent.getByRole('button', { name: 'Second chat' }),
      ).toHaveAttribute('aria-busy', 'true')
      expect(screen.queryByRole('alert')).toBeNull()
      expect(
        screen.getByRole('heading', { name: 'Chat history' }),
      ).toBeVisible()
      finishSecond(true)
      await waitFor(() =>
        expect(
          screen.queryByRole('heading', { name: 'Chat history' }),
        ).toBeNull(),
      )
      expect(
        screen.getByRole('button', { name: 'Show chat history' }),
      ).toBeVisible()
    },
  )

  it('invalidates opening when the user starts a new chat', async () => {
    let finish = (_ready: boolean) => {}
    const pending = new Promise<boolean>((resolve) => {
      finish = resolve
    })
    let isCurrent = () => false
    const { emitted } = mountHistory((_id, current) => {
      isCurrent = current
      return pending
    })
    await userEvent.click(
      screen.getByRole('button', { name: 'Show chat history' }),
    )
    const recent = within(screen.getByRole('region', { name: 'Recent' }))
    await userEvent.click(recent.getByRole('button', { name: 'First chat' }))
    expect(isCurrent()).toBe(true)
    await userEvent.click(
      screen.getByRole('button', { name: i18n.global.t('agent.newChat') }),
    )
    expect(isCurrent()).toBe(false)
    finish(false)
    await pending
    await nextTick()

    expect(emitted().newChat).toEqual([['new_chat_button']])
    expect(screen.queryByRole('heading', { name: 'Chat history' })).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Show chat history' }),
    ).toBeVisible()
  })

  it.for([true, false])(
    'keeps the original chat after Back and an obsolete %s result',
    async (result) => {
      let finish = (_ready: boolean) => {}
      const pending = new Promise<boolean>((resolve) => {
        finish = resolve
      })
      const select = vi.fn((id: string) =>
        id === 'first' ? pending : Promise.resolve(true),
      )
      mountHistory(select)
      await userEvent.click(
        screen.getByRole('button', { name: 'Show chat history' }),
      )
      const recent = within(screen.getByRole('region', { name: 'Recent' }))
      await userEvent.click(recent.getByRole('button', { name: 'First chat' }))
      await userEvent.click(
        screen.getByRole('button', { name: 'Back to previous chat' }),
      )
      await screen.findByRole('button', { name: 'Show chat history' })
      finish(result)
      await pending
      await nextTick()

      expect(select.mock.calls.map(([id]) => id)).toEqual(['first', 'previous'])
      expect(
        screen.getByRole('button', { name: 'Show chat history' }),
      ).toBeVisible()
      expect(screen.queryByRole('heading', { name: 'Chat history' })).toBeNull()
    },
  )

  it('does not return to a chat deleted while another chat is opening', async () => {
    let finish = (_ready: boolean) => {}
    const pending = new Promise<boolean>((resolve) => {
      finish = resolve
    })
    const select = vi.fn((id: string) =>
      id === 'first' ? pending : Promise.resolve(true),
    )
    const { emitted } = mountHistory(select)
    await userEvent.click(
      screen.getByRole('button', { name: 'Show chat history' }),
    )
    const recent = within(screen.getByRole('region', { name: 'Recent' }))
    await userEvent.click(recent.getByRole('button', { name: 'First chat' }))
    await userEvent.click(
      recent.getAllByRole('button', {
        name: i18n.global.t('agent.chatOptions'),
      })[2],
    )
    await userEvent.click(
      await screen.findByRole('menuitem', { name: i18n.global.t('g.delete') }),
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Back to previous chat' }),
    )
    finish(false)
    await pending
    await nextTick()

    expect(select.mock.calls.map(([id]) => id)).toEqual(['first'])
    expect(emitted().newChat).toEqual([['history_back']])
    expect(
      screen.getByRole('button', { name: 'Show chat history' }),
    ).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'Chat history' })).toBeNull()
  })

  it.for([false, true])(
    'P7-01: shows no edit notice naming the bound workflow for isMaximized=%s even after composer focus',
    async (isMaximized) => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      const pinia = getActivePinia()
      assert.exists(pinia)
      render(AgentPanel, {
        props: {
          entries: [],
          historyGroups: createHistoryGroups(),
          isMaximized,
          activeTab: { path: 'workflows/portrait.json', name: 'portrait' },
        },
        global: {
          plugins: [pinia, i18n],
          directives: { tooltip: {} },
        },
      })

      expect(screen.queryByRole('note')).toBeNull()
      expect(screen.queryByText(/The agent can now edit/i)).toBeNull()

      await user.click(screen.getByRole('textbox'))
      await vi.advanceTimersByTimeAsync(500)

      expect(screen.queryByRole('note')).toBeNull()
      expect(
        localStorage.getItem(
          StorageKeys.agentRunNoticeDismissed(getAccountStorageScope()),
        ),
      ).toBeNull()
    },
  )

  it('does not render a workflow selector chip and still attaches @ workflow references', async () => {
    const pinia = getActivePinia()
    assert.exists(pinia)
    const { emitted } = render(AgentPanel, {
      props: {
        entries: [],
        historyGroups: createHistoryGroups(),
        activeTab: { path: 'workflows/portrait.json', name: 'portrait' },
        availableWorkflows: [
          {
            id: 'wf-ref',
            name: 'Lighting Reference',
          },
        ],
        selectWorkflowReference: async (workflow) => ({
          id: workflow.id ?? 'wf-ref',
          name: workflow.name,
        }),
      },
      global: { plugins: [pinia, i18n] },
    })

    expect(screen.queryByRole('button', { name: 'Switch workflow' })).toBeNull()
    expect(
      screen.queryByText('Select a workflow for agent to work in'),
    ).toBeNull()

    const textbox = screen.getByRole('textbox')
    await userEvent.click(textbox)
    await userEvent.paste('@')
    await userEvent.click(screen.getByRole('menuitem', { name: 'Workflows' }))
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Lighting Reference' }),
    )
    await userEvent.paste('use this')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))

    expect(emitted().send).toEqual([
      [
        ' use this',
        [],
        [{ id: 'wf-ref', name: 'Lighting Reference', textOffset: 0 }],
      ],
    ])
  })

  it('disables sending when the target workflow is unavailable and starts a new chat from the notice', async () => {
    const pinia = getActivePinia()
    assert.exists(pinia)
    const { emitted } = render(AgentPanel, {
      props: {
        entries: [],
        historyGroups: createHistoryGroups(),
        workflowDetached: true,
        targetUnavailable: true,
      },
      global: { plugins: [pinia, i18n] },
    })

    expect(
      screen.getByText(i18n.global.t('agent.targetWorkflowUnavailable')),
    ).toBeVisible()
    const textbox = screen.getByRole('textbox')
    await userEvent.click(textbox)
    await userEvent.type(textbox, 'draft while unavailable{Enter}')

    expect(textbox).toHaveTextContent('draft while unavailable')
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    expect(emitted().send).toBeUndefined()

    await userEvent.click(
      within(screen.getByRole('note')).getByRole('button', {
        name: i18n.global.t('agent.startNewChat'),
      }),
    )
    expect(emitted().newChat).toEqual([['new_chat_button']])
  })

  it('shows the unavailable notice with New chat when an existing chat is detached from a closed tab, but not while restoring', async () => {
    const pinia = getActivePinia()
    assert.exists(pinia)
    const { rerender, emitted } = render(AgentPanel, {
      props: {
        entries: [],
        sessionId: 'th-closed-tab',
        historyGroups: createHistoryGroups(),
        workflowDetached: true,
        targetRestoring: true,
      },
      global: { plugins: [pinia, i18n] },
    })

    expect(
      screen.queryByText(i18n.global.t('agent.targetWorkflowUnavailable')),
    ).toBeNull()

    await rerender({ targetRestoring: false })

    expect(
      screen.getByText(i18n.global.t('agent.targetWorkflowUnavailable')),
    ).toBeVisible()
    await userEvent.click(
      within(screen.getByRole('note')).getByRole('button', {
        name: i18n.global.t('agent.startNewChat'),
      }),
    )
    expect(emitted().newChat).toEqual([['new_chat_button']])
  })

  it('shows the mismatch notice and emits showTarget when viewing a different workflow', async () => {
    const { emitted } = render(AgentPanel, {
      props: {
        entries: [],
        historyGroups: createHistoryGroups(),
        activeTab: { path: 'workflows/portrait.json', name: 'portrait' },
        visibleTabPath: 'workflows/other.json',
      },
      global: {
        plugins: [i18n],
        stubs: { Composer: true, EmptyState: true, PanelHeader: true },
      },
    })

    expect(screen.getByRole('note')).toHaveTextContent(
      i18n.global.t('agent.viewingDifferentWorkflow'),
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Show target workflow: portrait' }),
    )
    expect(emitted().showTarget).toHaveLength(1)
  })

  it('shows the targetless run notice 500ms after the first composer focus, and a refocus does not restart that deadline', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    mountTargetlessPanel()

    expect(screen.queryByRole('note')).toBeNull()
    await vi.advanceTimersByTimeAsync(500)
    expect(screen.queryByRole('note')).toBeNull()

    await user.click(screen.getByRole('textbox'))
    await vi.advanceTimersByTimeAsync(300)
    await user.click(document.body)
    await user.click(screen.getByRole('textbox'))
    await vi.advanceTimersByTimeAsync(199)
    expect(screen.queryByRole('note')).toBeNull()

    await vi.advanceTimersByTimeAsync(1)

    expect(screen.getByRole('note')).toHaveTextContent(
      i18n.global.t('agent.runNotice'),
    )
  })

  it('keeps the first-focus deadline through a chat-history round trip', async () => {
    vi.useFakeTimers()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    mountTargetlessPanel()

    await user.click(screen.getByRole('textbox'))
    await vi.advanceTimersByTimeAsync(300)
    await user.click(
      screen.getByRole('button', {
        name: i18n.global.t('agent.showChatHistory'),
      }),
    )
    await vi.advanceTimersByTimeAsync(200)
    await user.click(
      screen.getByRole('button', { name: 'Back to previous chat' }),
    )

    expect(screen.getByRole('note')).toHaveTextContent(
      i18n.global.t('agent.runNotice'),
    )
  })

  it('prioritizes an empty-canvas correction over target availability', () => {
    render(AgentPanel, {
      props: {
        entries: [],
        historyGroups: createHistoryGroups(),
        activeTab: { path: 'workflows/portrait.json', name: 'portrait' },
        canvasEmptyAfterTurn: true,
        targetUnavailable: true,
      },
      global: {
        plugins: [i18n],
        stubs: { Composer: true, EmptyState: true, PanelHeader: true },
      },
    })

    expect(screen.getByRole('note')).toHaveTextContent(
      i18n.global.t('agent.canvasIsEmptyAfterTurn'),
    )
    expect(screen.getByRole('note')).not.toHaveTextContent(
      i18n.global.t('agent.targetWorkflowUnavailable'),
    )
  })

  it('groups chat options with the title and separates history navigation', () => {
    const title = 'A comfortably short title'
    render(AgentPanel, {
      props: {
        entries: [],
        historyGroups: createHistoryGroups(),
        sessionId: 'thread-1',
        customTitle: title,
      },
      global: {
        plugins: [i18n],
        stubs: {
          Composer: true,
          EmptyState: true,
          PanelHeader: true,
        },
      },
    })

    const titleGroup = screen.getByRole('group', {
      name: i18n.global.t('agent.chatOptions'),
    })
    const titleButton = within(titleGroup).getByRole('button', { name: title })
    const optionsButton = within(titleGroup).getByRole('button', {
      name: i18n.global.t('agent.chatOptions'),
    })
    const historyButton = screen.getByRole('button', {
      name: i18n.global.t('agent.showChatHistory'),
    })

    expect(titleButton).toBeVisible()
    expect(optionsButton).toBeVisible()
    expect(titleGroup).not.toContainElement(historyButton)
  })

  it('focuses the composer input body after a suggestion and clears on blur', async () => {
    const user = userEvent.setup()
    const pinia = getActivePinia()!
    render(AgentPanel, {
      props: { entries: [], historyGroups: createHistoryGroups() },
      global: {
        plugins: [pinia, i18n],
      },
    })
    const prompt = i18n.global.t('agent.suggestedPrompts.local.0')
    const suggestion = screen.getByRole('button', { name: prompt })
    const textarea = screen.getByRole('textbox')

    await user.click(suggestion)
    await nextTick()

    expect(textarea).toHaveTextContent(prompt)
    expect(textarea).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'New chat' }))
    await nextTick()

    expect(textarea).not.toHaveFocus()
  })

  it.for([true, false])(
    'restores the edited prompt and its references (references: %s)',
    async (hasReferences) => {
      const user = userEvent.setup()
      const pinia = getActivePinia()!
      const prompt = 'Compare  with  please.'
      const turnId = toTurnId('msg-1')
      const references: WorkflowReference[] = hasReferences
        ? [
            { id: 'wf-b', name: 'Flow B', textOffset: 8 },
            { id: 'wf-a', name: 'Flow A', textOffset: 14 },
          ]
        : []
      useAgentComposerStore().setWorkflowReferences([
        { id: 'stale', name: 'Stale draft reference', textOffset: 0 },
      ])
      const { emitted } = render(AgentPanel, {
        props: {
          editableTurnId: turnId,
          entries: [
            {
              id: turnId,
              role: 'user',
              text: prompt,
              workflowReferences: references,
            },
          ],
          historyGroups: createHistoryGroups(),
        },
        global: {
          plugins: [pinia, i18n],
        },
      })
      const textarea = screen.getByRole('textbox')
      useAgentComposerStore().setText('unfinished draft')

      await user.click(screen.getByRole('button', { name: 'Edit' }))

      expect(textarea).toHaveTextContent(
        hasReferences
          ? 'Compare Flow B with Flow A please.'
          : 'Compare with please.',
      )
      expect(
        within(textarea).queryByText('Stale draft reference'),
      ).not.toBeInTheDocument()
      expect(textarea).toHaveFocus()

      await user.pointer({ target: textarea, offset: 0, keys: '[MouseLeft]' })
      await user.paste('Updated. ')
      expect(screen.getByTestId('user-message-bubble')).toHaveTextContent(
        hasReferences
          ? 'Compare Flow B with Flow A please.'
          : 'Compare with please.',
      )
      await user.click(screen.getByRole('button', { name: 'Send' }))

      expect(emitted().send[0]).toEqual(
        hasReferences
          ? [
              `Updated. ${prompt}`,
              [],
              references.map((reference) => ({
                ...reference,
                textOffset: reference.textOffset + 9,
              })),
            ]
          : [`Updated. ${prompt}`, []],
      )
    },
  )

  it('switches into history mode and routes history actions', async () => {
    const user = userEvent.setup()
    const selectHistory = vi.fn(async () => true)
    const { emitted } = render(AgentPanel, {
      props: {
        entries: [],
        historyGroups: createHistoryGroups(),
        selectHistory,
      },
      global: {
        plugins: [i18n],
        stubs: {
          ChatHistoryScreen: chatHistoryStub,
          Composer: true,
          EmptyState: true,
          PanelHeader: true,
        },
      },
    })

    await user.click(
      screen.getByRole('button', {
        name: i18n.global.t('agent.showChatHistory'),
      }),
    )
    await nextTick()

    expect(emitted().openHistory).toHaveLength(1)
    expect(screen.getByTestId('chat-history')).toBeInTheDocument()
    expect(
      screen.queryByText('The AI agent can make mistakes'),
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Back to chat' }))
    await nextTick()

    expect(screen.queryByTestId('chat-history')).not.toBeInTheDocument()

    await user.click(
      screen.getByRole('button', {
        name: i18n.global.t('agent.showChatHistory'),
      }),
    )
    await nextTick()

    await user.click(screen.getByRole('button', { name: 'Delete saved chat' }))
    await user.click(screen.getByRole('button', { name: 'Copy saved chat' }))
    await user.click(screen.getByRole('button', { name: 'Rename saved chat' }))
    await user.click(screen.getByRole('button', { name: 'Open saved chat' }))
    await nextTick()

    expect(emitted().deleteHistory).toEqual([['history-1']])
    expect(emitted().copyHistory).toEqual([['history-1']])
    expect(emitted().renameHistory).toEqual([
      ['history-1', 'Renamed saved chat'],
    ])
    expect(selectHistory).toHaveBeenCalledExactlyOnceWith(
      'history-1',
      expect.any(Function),
    )
    await waitFor(() =>
      expect(screen.queryByTestId('chat-history')).not.toBeInTheDocument(),
    )
  })

  it('renames the current chat from the title button', async () => {
    const user = userEvent.setup()
    const { emitted } = render(AgentPanel, {
      props: {
        entries: [],
        historyGroups: createHistoryGroups(),
        sessionId: 'thread-1',
        customTitle: 'Before title',
      },
      global: {
        plugins: [i18n],
        stubs: {
          Composer: true,
          EmptyState: true,
          PanelHeader: true,
        },
      },
    })

    await user.click(screen.getByRole('button', { name: 'Before title' }))
    await nextTick()
    const renameInput = screen.getByRole('textbox', {
      name: i18n.global.t('g.rename'),
    })
    await user.clear(renameInput)
    await user.type(renameInput, 'After title{Enter}')
    await nextTick()

    expect(emitted().renameChat).toHaveLength(1)
    expect(emitted().renameChat[0]).toEqual(['After title'])
    expect(screen.getByRole('button', { name: 'Before title' })).toHaveFocus()
  })

  it('cancels an active title edit without renaming when switching to another chat or blank tab', async () => {
    const user = userEvent.setup()
    const { emitted, rerender } = render(AgentPanel, {
      props: {
        entries: [],
        historyGroups: createHistoryGroups(),
        sessionId: null,
        chatKey: 'blank:tab-a',
        customTitle: 'Tab A title',
      },
      global: {
        plugins: [i18n],
        stubs: {
          Composer: true,
          EmptyState: true,
          PanelHeader: true,
        },
      },
    })

    await user.click(screen.getByRole('button', { name: 'Tab A title' }))
    await nextTick()
    const renameInput = screen.getByRole('textbox', {
      name: i18n.global.t('g.rename'),
    })
    await user.clear(renameInput)
    await user.type(renameInput, 'Edited A title')

    await rerender({
      sessionId: null,
      chatKey: 'blank:tab-b',
      customTitle: 'Tab B title',
    })
    await nextTick()

    expect(
      screen.queryByRole('textbox', { name: i18n.global.t('g.rename') }),
    ).not.toBeInTheDocument()
    expect(emitted().renameChat).toBeUndefined()
  })

  it('cancels chat rename without emitting a rename', async () => {
    const user = userEvent.setup()
    const { emitted } = render(AgentPanel, {
      props: {
        entries: [],
        historyGroups: createHistoryGroups(),
        sessionId: 'thread-1',
        customTitle: 'Draft title',
      },
      global: {
        plugins: [i18n],
        stubs: {
          Composer: true,
          EmptyState: true,
          PanelHeader: true,
        },
      },
    })

    await user.click(screen.getByRole('button', { name: 'Draft title' }))
    await nextTick()
    await user.type(
      screen.getByRole('textbox', { name: i18n.global.t('g.rename') }),
      ' ignored{Escape}',
    )
    await nextTick()

    expect(emitted().renameChat).toBeUndefined()
    expect(screen.getByRole('button', { name: 'Draft title' })).toHaveFocus()
  })

  it('commits the rename and emits when the input loses focus', async () => {
    const user = userEvent.setup()
    const { emitted } = render(AgentPanel, {
      props: {
        entries: [],
        historyGroups: createHistoryGroups(),
        sessionId: 'thread-1',
        customTitle: 'Original title',
      },
      global: {
        plugins: [i18n],
        stubs: {
          Composer: true,
          EmptyState: true,
          PanelHeader: true,
        },
      },
    })

    await user.click(screen.getByRole('button', { name: 'Original title' }))
    await nextTick()
    const renameInput = screen.getByRole('textbox', {
      name: i18n.global.t('g.rename'),
    })
    await user.clear(renameInput)
    await user.type(renameInput, 'Blur committed title')
    await user.click(
      screen.getByRole('button', {
        name: i18n.global.t('agent.showChatHistory'),
      }),
    )
    await nextTick()

    expect(emitted().renameChat).toHaveLength(1)
    expect(emitted().renameChat[0]).toEqual(['Blur committed title'])
  })

  it('discards empty and unchanged renames without emitting', async () => {
    const user = userEvent.setup()
    const { emitted: emittedEmpty } = render(AgentPanel, {
      props: {
        entries: [],
        historyGroups: createHistoryGroups(),
        sessionId: 'thread-1',
        customTitle: 'Kept title',
      },
      global: {
        plugins: [i18n],
        stubs: {
          Composer: true,
          EmptyState: true,
          PanelHeader: true,
        },
      },
    })

    await user.click(screen.getByRole('button', { name: 'Kept title' }))
    await nextTick()
    const renameInput = screen.getByRole('textbox', {
      name: i18n.global.t('g.rename'),
    })
    await user.clear(renameInput)
    await user.keyboard('{Enter}')
    await nextTick()

    expect(emittedEmpty().renameChat).toBeUndefined()

    await user.click(screen.getByRole('button', { name: 'Kept title' }))
    await nextTick()
    await user.keyboard('{Enter}')
    await nextTick()

    expect(emittedEmpty().renameChat).toBeUndefined()
  })

  it('deletes only a current chat with a session id', async () => {
    const user = userEvent.setup()
    const { emitted } = render(AgentPanel, {
      props: {
        entries: [],
        historyGroups: createHistoryGroups(),
        sessionId: 'thread-1',
      },
      global: {
        plugins: [i18n],
        stubs: {
          Composer: true,
          EmptyState: true,
          PanelHeader: true,
        },
      },
    })

    await user.click(
      screen.getByRole('button', { name: i18n.global.t('agent.chatOptions') }),
    )
    await user.click(
      screen.getByRole('menuitem', { name: i18n.global.t('g.delete') }),
    )

    expect(emitted().deleteHistory).toHaveLength(1)
    expect(emitted().deleteHistory[0]).toEqual(['thread-1'])
  })

  it('hides the chat options dropdown when sessionId is null', () => {
    const { emitted } = render(AgentPanel, {
      props: {
        entries: [],
        historyGroups: createHistoryGroups(),
        sessionId: null,
        customTitle: 'Null session chat',
      },
      global: {
        plugins: [i18n],
        stubs: { Composer: true, EmptyState: true, PanelHeader: true },
      },
    })

    expect(
      screen.queryByRole('button', {
        name: i18n.global.t('agent.chatOptions'),
      }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Null session chat' }),
    ).toBeInTheDocument()
    expect(emitted().deleteHistory).toBeUndefined()
  })

  it('forwards header and composer actions', async () => {
    const user = userEvent.setup()
    const { emitted } = render(AgentPanel, {
      props: { entries: [], historyGroups: createHistoryGroups() },
      global: {
        plugins: [i18n],
        stubs: {
          ChatHistoryScreen: chatHistoryStub,
          Composer: eventComposerStub,
          EmptyState: true,
          PanelHeader: eventPanelHeaderStub,
        },
      },
    })

    await user.click(
      screen.getByRole('button', {
        name: i18n.global.t('agent.showChatHistory'),
      }),
    )
    await nextTick()
    expect(screen.getByTestId('chat-history')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Header new chat' }))
    await nextTick()
    expect(screen.queryByTestId('chat-history')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Header toggle size' }))
    await user.click(screen.getByRole('button', { name: 'Header close' }))
    await user.click(screen.getByRole('button', { name: 'Composer send' }))
    await user.click(screen.getByRole('button', { name: 'Composer stop' }))
    await user.click(screen.getByRole('button', { name: 'Composer attach' }))
    await user.click(screen.getByRole('button', { name: 'Composer assets' }))
    await user.click(
      screen.getByRole('button', { name: 'Composer select nodes' }),
    )
    await user.click(
      screen.getByRole('button', { name: 'Composer remove tag' }),
    )
    await user.click(screen.getByRole('button', { name: 'Composer mention' }))

    expect(emitted().newChat).toHaveLength(1)
    expect(emitted().toggleSize).toHaveLength(1)
    expect(emitted().close).toHaveLength(1)
    expect(emitted().send).toEqual([['Forwarded prompt', []]])
    expect(emitted().stop).toHaveLength(1)
    expect(emitted().attach).toHaveLength(1)
    expect(emitted().openAssets).toHaveLength(1)
    expect(emitted().selectNodes).toHaveLength(1)
    expect(emitted().removeTag).toEqual([['tag-1']])
    expect(emitted().mentionPick).toEqual([
      [{ id: 'node-1', title: 'KSampler' }],
    ])
  })

  it('delegates attachment changes to the composer', async () => {
    const user = userEvent.setup()
    render(attachmentDelegationHarness, {
      global: {
        plugins: [i18n],
        stubs: {
          Composer: eventComposerStub,
          EmptyState: true,
          PanelHeader: true,
        },
      },
    })

    await user.click(screen.getByRole('button', { name: 'Add attachment' }))
    await user.click(screen.getByRole('button', { name: 'Update attachment' }))
    await user.click(screen.getByRole('button', { name: 'Remove attachment' }))

    expect(attachmentCalls.add).toEqual([[attachment]])
    expect(attachmentCalls.update).toEqual([
      [attachment.id, { uploading: false }],
    ])
    expect(attachmentCalls.remove).toEqual([[attachment.id]])
  })

  it('inserts an empty state suggestion into the composer draft', async () => {
    const user = userEvent.setup()
    render(AgentPanel, {
      props: { entries: [], historyGroups: createHistoryGroups() },
      global: {
        plugins: [i18n],
        stubs: {
          Composer: eventComposerStub,
          EmptyState: eventEmptyStateStub,
          PanelHeader: true,
        },
      },
    })

    await user.click(
      screen.getByRole('button', { name: 'Empty state suggestion' }),
    )

    expect(draftCalls.insert).toEqual([
      [suggestedPrompt, suggestedPromptAttribution],
    ])
    expect(draftCalls.replaceDraft).toEqual([])
  })

  it('replaces the composer draft when a conversation prompt is edited', async () => {
    const user = userEvent.setup()
    render(AgentPanel, {
      props: {
        entries: [{ id: toTurnId('msg-1'), role: 'user', text: editedPrompt }],
        historyGroups: createHistoryGroups(),
      },
      global: {
        plugins: [i18n],
        stubs: {
          Composer: eventComposerStub,
          ConversationView: eventConversationViewStub,
          PanelHeader: true,
        },
      },
    })

    await user.click(
      screen.getByRole('button', { name: 'Conversation edit prompt' }),
    )

    expect(draftCalls.replaceDraft).toEqual([[editedPrompt]])
    expect(draftCalls.insert).toEqual([])
  })
})

it('restores the intro once the greeting is no longer visible even if its prop remains', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: false })
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  const view = render(AgentPanel, {
    props: {
      entries: [],
      historyGroups: createHistoryGroups(),
      workflowDetached: true,
      greeting: { variant: 'B', canvas: 'workflow' },
    },
    global: { plugins: [i18n] },
  })
  await user.click(screen.getByRole('textbox'))
  await vi.advanceTimersByTimeAsync(500)
  expect(screen.queryByRole('note')).not.toBeInTheDocument()

  await view.rerender({
    entries: [{ id: toTurnId('sent-message'), role: 'user', text: 'Help me' }],
  })
  expect(
    screen.queryByRole('heading', {
      name: 'A little help to get you started!',
    }),
  ).not.toBeInTheDocument()
  expect(screen.getByRole('note')).toHaveTextContent(
    i18n.global.t('agent.runNotice'),
  )
})

describe('AgentPanel turn wait notice', () => {
  function waitingEntries({
    id = 'msg-1',
    messageId,
    reason = 'turn_user_full',
    limit,
    episode = 1,
    streaming = true,
    withOpenAsk = false,
  }: {
    id?: string
    messageId?: string
    reason?: string
    limit?: number
    episode?: number
    streaming?: boolean
    withOpenAsk?: boolean
  } = {}): ConversationEntry[] {
    const turnId = toTurnId(id)
    return [
      { id: turnId, role: 'user', text: 'Build a workflow' },
      {
        id: turnId,
        role: 'assistant',
        streaming,
        thinking: false,
        parts: withOpenAsk
          ? [
              {
                type: 'runApproval',
                askId: 'ask-1',
                workflowName: 'Portrait',
              },
            ]
          : [],
        waitHint: {
          ...(messageId !== undefined ? { messageId } : {}),
          reason,
          position: 1,
          ...(limit !== undefined ? { limit } : {}),
          episode,
        },
      },
    ]
  }

  function renderPanel(entries: ConversationEntry[], extra = {}) {
    const pinia = getActivePinia()
    assert.exists(pinia)
    return render(AgentPanel, {
      props: {
        entries,
        streaming: entries.some(
          (entry) => entry.role === 'assistant' && entry.streaming,
        ),
        historyGroups: createHistoryGroups(),
        ...extra,
      },
      global: {
        plugins: [pinia, i18n],
        directives: { tooltip: {} },
        stubs: { PanelHeader: true },
      },
    })
  }

  it.for([
    'turn_user_full',
    'user_inflight',
    'turn_queue_position',
    'queue_position',
    'queue_full',
  ])(
    'shows the dismissible composer notice for own-limit wait reason %s without blocking the composer',
    (reason) => {
      renderPanel(waitingEntries({ reason }))

      const stack = screen.getByTestId('agent-composer-stack')
      expect(within(stack).getByRole('status')).toHaveTextContent(
        'Your agents are all busy. This starts when one of them finishes.',
      )
      expect(screen.getByText('Waiting to start…')).toBeInTheDocument()
      expect(screen.getByRole('textbox')).toBeEnabled()
    },
  )

  it('sends a follow-up while the own-limit notice is showing', async () => {
    const { emitted } = renderPanel(waitingEntries())
    const stack = screen.getByTestId('agent-composer-stack')
    const textbox = screen.getByRole('textbox')
    await userEvent.click(textbox)
    await userEvent.paste('queue a follow-up')

    expect(within(stack).getByRole('status')).toHaveTextContent(
      'Your agents are all busy. This starts when one of them finishes.',
    )
    expect(screen.getByRole('button', { name: 'Stop' })).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(emitted().send).toEqual([['queue a follow-up', []]])
  })

  it('renders the server concurrency limit copy when waitHint includes limit', () => {
    renderPanel(waitingEntries({ reason: 'turn_user_full', limit: 3 }))

    const stack = screen.getByTestId('agent-composer-stack')
    expect(within(stack).getByRole('status')).toHaveTextContent(
      '3 agents are working. This starts when one of them finishes.',
    )
  })

  it.for([
    'workspace_inflight',
    'fleet_capacity',
    'upstream_throttled',
    'turn_capacity_unavailable',
    'unexpected_reason',
  ])(
    'does not show the composer notice for outside wait reason %s',
    (reason) => {
      renderPanel(waitingEntries({ reason }))

      const stack = screen.getByTestId('agent-composer-stack')
      expect(within(stack).queryByRole('status')).toBeNull()
      expect(
        screen.getByText('Agent is busy. Starting soon…'),
      ).toBeInTheDocument()
    },
  )

  it('hides the composer notice while opening a chat, during an open ask, or once settled', async () => {
    const { rerender } = renderPanel(waitingEntries(), {
      openingWorkflowName: 'portrait',
    })
    expect(
      within(screen.getByTestId('agent-composer-stack')).queryByRole('status'),
    ).toBeNull()

    await rerender({
      openingWorkflowName: undefined,
      entries: waitingEntries({ withOpenAsk: true }),
    })
    expect(
      within(screen.getByTestId('agent-composer-stack')).queryByRole('status'),
    ).toBeNull()

    await rerender({
      openingWorkflowName: undefined,
      entries: waitingEntries({ streaming: false }),
    })
    expect(
      within(screen.getByTestId('agent-composer-stack')).queryByRole('status'),
    ).toBeNull()
  })

  it('keeps dismissal across remount for the same wait episode and reappears for a new episode or message', async () => {
    const user = userEvent.setup()
    const firstWait = waitingEntries({ id: 'msg-1', episode: 1, limit: 3 })
    const firstView = renderPanel(firstWait)

    const firstStack = screen.getByTestId('agent-composer-stack')
    await user.click(
      within(firstStack).getByRole('button', { name: 'Dismiss' }),
    )
    expect(within(firstStack).queryByRole('status')).toBeNull()
    expect(screen.getByText('Waiting to start…')).toBeInTheDocument()

    firstView.unmount()

    const reopenedView = renderPanel(firstWait)
    expect(
      within(screen.getByTestId('agent-composer-stack')).queryByRole('status'),
    ).toBeNull()

    await reopenedView.rerender({
      entries: waitingEntries({ id: 'msg-1', episode: 2, limit: 3 }),
    })
    expect(
      within(screen.getByTestId('agent-composer-stack')).getByRole('status'),
    ).toHaveTextContent(
      '3 agents are working. This starts when one of them finishes.',
    )

    await user.click(
      within(screen.getByTestId('agent-composer-stack')).getByRole('button', {
        name: 'Dismiss',
      }),
    )
    expect(
      within(screen.getByTestId('agent-composer-stack')).queryByRole('status'),
    ).toBeNull()

    await reopenedView.rerender({
      entries: waitingEntries({ id: 'msg-2', episode: 1, limit: 3 }),
    })
    expect(
      within(screen.getByTestId('agent-composer-stack')).getByRole('status'),
    ).toBeInTheDocument()

    await reopenedView.rerender({
      entries: [
        { id: toTurnId('msg-2'), role: 'user', text: 'Build a workflow' },
        {
          id: toTurnId('msg-2'),
          role: 'assistant',
          streaming: true,
          thinking: false,
          parts: [],
        },
      ],
    })
    expect(
      within(screen.getByTestId('agent-composer-stack')).queryByRole('status'),
    ).toBeNull()
  })

  it('keeps dismissal when entry.id is re-keyed to the server turn_id after rehydration', async () => {
    const user = userEvent.setup()
    const firstView = renderPanel(
      waitingEntries({ id: 'msg-1', messageId: 'msg-1', episode: 1, limit: 3 }),
    )

    const firstStack = screen.getByTestId('agent-composer-stack')
    await user.click(
      within(firstStack).getByRole('button', { name: 'Dismiss' }),
    )
    expect(within(firstStack).queryByRole('status')).toBeNull()

    firstView.unmount()

    renderPanel(
      waitingEntries({
        id: 'server-turn-1',
        messageId: 'msg-1',
        episode: 1,
        limit: 3,
      }),
    )
    expect(
      within(screen.getByTestId('agent-composer-stack')).queryByRole('status'),
    ).toBeNull()
    expect(screen.getByText('Waiting to start…')).toBeInTheDocument()
  })

  it('shows a new wait notice after mid-wait hydrate, real work, and a subsequent wait', async () => {
    const user = userEvent.setup()
    const conversationStore = useAgentConversationStore()
    const turnId = toTurnId('msg-1')
    const waitFrame = () => ({
      type: 'agent_turn_status' as const,
      data: {
        phase: 'wait' as const,
        reason: 'turn_user_full',
        position: 0,
        wait_seconds: 0,
        limit: 3,
        thread_id: 'th-1',
        message_id: turnId,
      },
    })

    conversationStore.setThreadId('th-1')
    conversationStore.startTurn(turnId)
    conversationStore.recordUser(turnId, 'Build a workflow')
    conversationStore.ingest(waitFrame())

    const view = renderPanel(conversationStore.entries)
    const stack = screen.getByTestId('agent-composer-stack')
    await user.click(within(stack).getByRole('button', { name: 'Dismiss' }))
    expect(within(stack).queryByRole('status')).toBeNull()

    conversationStore.hydrate([
      {
        id: 'u1',
        thread_id: 'th-1',
        turn_id: 'server-turn-1',
        role: 'user',
        seq: 1,
        content: { text: 'Build a workflow' },
        status: 'complete',
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: turnId,
        thread_id: 'th-1',
        turn_id: 'server-turn-1',
        role: 'assistant',
        seq: 2,
        content: {},
        status: 'streaming',
        created_at: '2026-01-01T00:00:01Z',
      },
    ])
    conversationStore.ingest({
      type: 'agent_thinking',
      data: {
        delta: 'Inspecting graph',
        message_id: turnId,
        thread_id: 'th-1',
      },
    })
    conversationStore.ingest(waitFrame())

    await view.rerender({ entries: conversationStore.entries })
    const assistant = conversationStore.entries.find(
      (entry) => entry.role === 'assistant',
    )
    expect(
      assistant?.role === 'assistant' ? assistant.waitHint?.episode : undefined,
    ).toBe(2)
    expect(within(stack).getByRole('status')).toHaveTextContent(
      '3 agents are working. This starts when one of them finishes.',
    )
  })
})
