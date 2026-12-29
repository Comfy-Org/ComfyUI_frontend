import { reportError } from '@comfyorg/telemetry/reportError'
import { render } from '@testing-library/vue'
import { assert, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { i18n } from '@/i18n'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import {
  getAccountStorageScope,
  StorageKeys,
} from '@/platform/workflow/persistence/base/storageKeys'
import { createMockLoadedWorkflow } from '@/utils/__tests__/litegraphTestUtils'
import type {
  AgentRestClient,
  ThreadListing,
} from '@/workbench/extensions/agent/services/agent/agentRestClient'
import { AgentApiError } from '@/workbench/extensions/agent/services/agent/agentRestClient'
import { useAgentChatHistoryStore } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentOpenChatsStore } from '@/workbench/extensions/agent/stores/agent/agentOpenChatsStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'

import { useAgentChatHistoryCommands } from './useAgentChatHistoryCommands'

vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@comfyorg/telemetry'))

const LOOPBACK_MESSAGE = 'Open ComfyUI on the computer it runs on.'

function loopbackRefusal(): ThreadListing {
  return {
    status: 'failed',
    cause: new AgentApiError(LOOPBACK_MESSAGE, 403, {
      error: LOOPBACK_MESSAGE,
      code: 'agent_loopback_only',
    }),
  }
}

function setup({
  threadId = null,
  bound = null,
}: { threadId?: string | null; bound?: string | null } = {}) {
  const history = useAgentChatHistoryStore()
  history.replaceAll([
    { id: 'chat-1', title: 'Chat one', titleSource: 'server', updatedAt: 1 },
  ])
  const listThreads = vi.fn<AgentRestClient['listThreads']>(async () => ({
    status: 'complete',
    threads: [],
  }))
  const deleteThread = vi.fn<AgentRestClient['deleteThread']>(
    async () => undefined,
  )
  const state = { threadId }
  const session = {
    threadId: () => state.threadId,
    boundWorkflowId: () => bound,
    forgetChat: vi.fn(),
    discardThread: vi.fn((_id: string): string[] => []),
    discardChatDraft: vi.fn(),
  }
  const provisionalTitles = ref(new Map<string, string>())
  const surfaceError = vi.fn()
  const leaveDeletedChat = vi.fn()

  let commands: ReturnType<typeof useAgentChatHistoryCommands> | undefined
  const { unmount } = render(
    defineComponent({
      setup() {
        commands = useAgentChatHistoryCommands({
          rest: { listThreads, deleteThread },
          history,
          session,
          workflowIds: {
            persistedCloudIdFor: () => undefined,
            forgetCloudWorkflowId: vi.fn(),
          },
          provisionalTitles,
          surfaceError,
          leaveDeletedChat,
        })
        return () => null
      },
    }),
    { global: { plugins: [i18n] } },
  )
  assert.exists(commands)
  return {
    commands,
    history,
    listThreads,
    deleteThread,
    session,
    state,
    provisionalTitles,
    surfaceError,
    leaveDeletedChat,
    unmount,
  }
}

function toastTitles(kind: 'warning' | 'error'): string[] {
  return useToast()
    .toasts.filter((toast) => toast.kind === kind)
    .map((toast) => toast.title)
}

describe('useAgentChatHistoryCommands', () => {
  describe('history refresh', () => {
    it('fences the panel on a loopback refusal and lifts it after a later complete refresh', async () => {
      const { commands, listThreads, surfaceError } = setup()
      listThreads.mockResolvedValueOnce(loopbackRefusal())

      await commands.refreshHistory()

      expect(commands.hostFenced.value).toBe(true)
      expect(commands.hostFenceMessage.value).toBe(LOOPBACK_MESSAGE)
      expect(surfaceError).not.toHaveBeenCalled()

      await commands.refreshHistory()

      expect(commands.hostFenced.value).toBe(false)
      expect(commands.hostFenceMessage.value).toBeUndefined()
    })

    it('keeps the fence when a refresh fails for another reason', async () => {
      const { commands, listThreads } = setup()
      listThreads
        .mockResolvedValueOnce(loopbackRefusal())
        .mockResolvedValueOnce({ status: 'failed', cause: new Error('boom') })

      await commands.refreshHistory()
      await commands.refreshHistory('none')

      expect(commands.hostFenced.value).toBe(true)
    })

    it('surfaces an ordinary failure only when the refresh asks for the error overlay', async () => {
      const { commands, listThreads, surfaceError } = setup()
      listThreads.mockResolvedValue({
        status: 'failed',
        cause: new Error('boom'),
      })

      await commands.refreshHistory('none')
      expect(surfaceError).not.toHaveBeenCalled()

      await commands.refreshHistory()
      expect(surfaceError).toHaveBeenCalledExactlyOnceWith('boom')
      expect(commands.hostFenced.value).toBe(false)
    })

    it.for([
      { status: 429, sentryMode: 'never' },
      { status: 500, sentryMode: undefined },
    ])(
      'reports a $status thread-list failure with Sentry mode $sentryMode',
      async ({ status, sentryMode }) => {
        const { commands, listThreads } = setup()
        const cause = new AgentApiError(
          '',
          status,
          {},
          undefined,
          'list_threads',
        )
        listThreads.mockResolvedValueOnce({ status: 'failed', cause })
        vi.mocked(reportError).mockClear()

        await commands.refreshHistory('none')

        expect(reportError).toHaveBeenCalledOnce()
        const [reported, options] = vi.mocked(reportError).mock.calls[0]
        expect(reported).toBe(cause)
        expect(options.errorType).toBe('agent_thread_list_load_failed')
        expect(options.sentryMode).toBe(sentryMode)
      },
    )

    it('warns once per incomplete-history reason', async () => {
      const { commands, listThreads } = setup()
      listThreads.mockResolvedValue({
        status: 'incomplete',
        reason: 'missing_cursor',
        threads: [],
      })

      await commands.refreshHistory()
      await commands.refreshHistory()

      expect(toastTitles('warning')).toHaveLength(1)
    })
  })

  describe('rename', () => {
    it('keeps a blank chat title provisional until the chat has a thread', () => {
      const { commands, provisionalTitles, history } = setup()
      const blankChatId = useAgentConversationStore().activeBlankChatId

      commands.renameCurrentChat('Draft title')

      expect(provisionalTitles.value.get(blankChatId)).toBe('Draft title')
      expect(history.titleFor('chat-1')).toBeUndefined()
    })

    it('renames the open chat and any history row in the history store', () => {
      const { commands, provisionalTitles, history } = setup({
        threadId: 'chat-1',
      })

      commands.renameCurrentChat('Renamed')
      expect(history.titleFor('chat-1')).toBe('Renamed')

      commands.renameChat('chat-1', 'Again')
      expect(history.titleFor('chat-1')).toBe('Again')
      expect(provisionalTitles.value.size).toBe(0)
    })
  })

  describe('delete', () => {
    it("keeps the original's chats when its Save As copy is deleted before the copy has its own id", async () => {
      localStorage.setItem(
        StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
        JSON.stringify({
          'wf-portrait': {
            tabPath: 'workflows/Portrait copy.json',
            graphId: null,
            confirmedAt: Date.now(),
            followsSaveAs: true,
          },
        }),
      )
      const { history } = setup({ bound: 'wf-portrait' })
      history.replaceAll([
        {
          id: 'chat-portrait',
          title: 'Portrait chat',
          titleSource: 'server',
          updatedAt: 1,
          workflowId: 'wf-portrait',
        },
      ])
      const workflows = useWorkflowStore()
      const copy = createMockLoadedWorkflow({
        path: 'workflows/Portrait copy.json',
        isTemporary: false,
        delete: async () => {},
      })
      workflows.attachWorkflow(copy)
      vi.spyOn(useAgentPanelStore(), 'isRetainedTarget').mockReturnValue(true)

      await workflows.deleteWorkflow(copy)

      expect(history.sessions.map(({ id }) => id)).toEqual(['chat-portrait'])
      expect(
        useAgentWorkflowTabBindingStore().followsSaveAs('wf-portrait'),
      ).toBe(true)
    })

    it('leaves the deleted open chat and forgets it locally once the delete commits', async () => {
      const { commands, history, session, leaveDeletedChat } = setup({
        threadId: 'chat-1',
      })
      history.setActive('chat-1')
      useAgentOpenChatsStore().remember('wf-1', 'chat-1')

      await commands.deleteChat('chat-1')

      expect(leaveDeletedChat).toHaveBeenCalledOnce()
      expect(session.forgetChat).toHaveBeenCalledWith('chat-1')
      expect(session.discardChatDraft).toHaveBeenCalledWith('chat-1')
      expect(useAgentOpenChatsStore().recall('wf-1')).toBeUndefined()
      expect(history.sessions.map((session) => session.id)).not.toContain(
        'chat-1',
      )
    })

    it('does not leave the open chat when another chat is deleted', async () => {
      const { commands, history, leaveDeletedChat } = setup({
        threadId: 'other',
      })
      history.setActive('other')

      await commands.deleteChat('chat-1')

      expect(leaveDeletedChat).not.toHaveBeenCalled()
    })

    it('restores the chat on failure, offers a retry, and withdraws the toast on unmount', async () => {
      const { commands, history, deleteThread, unmount } = setup()
      deleteThread.mockRejectedValueOnce(new AgentApiError('nope', 500, {}))

      await commands.deleteChat('chat-1')

      expect(history.sessions.map((session) => session.id)).toContain('chat-1')
      expect(toastTitles('error')).toEqual([
        i18n.global.t('agent.deleteFailed'),
      ])

      unmount()

      expect(toastTitles('error')).toEqual([])
    })
  })
})
