import { useTelemetry } from '@comfyorg/telemetry'
import { render } from '@testing-library/vue'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, ref } from 'vue'

import { i18n } from '@/i18n'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import type { AgentTurnReceipt } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { useAgentChatHistoryStore } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import type { GateHoldSnapshot } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentOpenChatsStore } from '@/workbench/extensions/agent/stores/agent/agentOpenChatsStore'

import { pendingAssetOwnerKey } from './useAgentDraftSubmission'
import type { SubmissionMeta } from './useAgentDraftSubmission'
import type { useAgentSession } from './useAgentSession'
import { useAgentTurnDispatch } from './useAgentTurnDispatch'

vi.mock(import('firebase/auth'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(
  import('@/platform/telemetry/providers/host/HostTelemetrySink'),
  () => ({ trackHostProactiveGreetingMessage: () => false }),
)

const telemetry = {
  trackAgentMessageSent: vi.fn(),
  trackAgentRunApprovalShown: vi.fn(),
  trackAgentRunApprovalResolved: vi.fn(),
  trackAgentRunApprovalAnswerFailed: vi.fn(),
}

const workflow = {
  path: 'workflows/a.json',
  instanceId: 'tab-a',
} as ComfyWorkflow

function meta(clientMessageId = 'send-1'): SubmissionMeta {
  return {
    clientMessageId,
    inputMethod: 'typed',
    starterPrompt: null,
    skillCount: 0,
  }
}

type AgentSession = ReturnType<typeof useAgentSession>
type SendMessage = AgentSession['sendMessage']

function setup({
  allowed = true,
  held = false,
  sendMessage = vi.fn<SendMessage>(async (...args) => {
    args[6]?.()
    return true
  }),
}: {
  allowed?: boolean
  held?: boolean
  sendMessage?: ReturnType<typeof vi.fn<SendMessage>>
} = {}) {
  const composerStore = useAgentComposerStore()
  const conversationStore = useAgentConversationStore()
  const history = useAgentChatHistoryStore()
  const openChats = useAgentOpenChatsStore()

  const session = {
    threadId: computed<string | null>(() => 'thread-1'),
    sendMessage,
    stopTurn: vi.fn<AgentSession['stopTurn']>(async () => {}),
    answerAsk: vi.fn<AgentSession['answerAsk']>(async () => true),
  }
  const proactive = {
    scope: ref('scope-1'),
    attribution: ref(null),
    accepted: vi.fn(),
    refresh: vi.fn(async () => {}),
  }
  const withdrawSubmission = vi.fn()
  const refreshHistory = vi.fn(async () => undefined)
  const openWorkflow = vi.fn(async () => true)
  const commitCanvasPlacement = vi.fn()

  let dispatch: ReturnType<typeof useAgentTurnDispatch> | undefined
  const { unmount } = render(
    defineComponent({
      setup() {
        dispatch = useAgentTurnDispatch({
          session,
          prerequisites: {
            ensureSendAllowed: vi.fn(async () => allowed),
            sendWithFundsRecheck: (
              send: (onAccepted: () => void) => Promise<boolean>,
            ) => send(() => {}),
          },
          proactive: proactive as never,
          nodeReferences: {
            resolveSendSelection: () => ({
              selectionWorkflow: workflow,
              sentNodes: [],
            }),
          },
          resolver: {
            cloudIdFor: () => 'wf-1',
            boundOrOpenWorkflowFor: () => workflow,
          },
          originWorkflow: () => workflow,
          openWorkflow,
          canvasStaleCause: () => null,
          commitCanvasPlacement,
          refreshHistory,
          heldOnCurrentChat: () => held,
          withdrawSubmission,
        })
        return () => null
      },
    }),
    { global: { plugins: [i18n] } },
  )
  assert.exists(dispatch)
  return {
    dispatch,
    session,
    proactive,
    composerStore,
    conversationStore,
    history,
    openChats,
    withdrawSubmission,
    refreshHistory,
    openWorkflow,
    commitCanvasPlacement,
    unmount,
  }
}

function receipt(): AgentTurnReceipt {
  return {
    thread_id: 'thread-2',
    message_id: 'message-1',
    workflow_id: 'wf-1',
  }
}

beforeEach(() => {
  vi.mocked(useTelemetry).mockReturnValue(telemetry as never)
})

describe('useAgentTurnDispatch', () => {
  describe('sendTurn', () => {
    it('withdraws without dispatching when prerequisites refuse', async () => {
      const { dispatch, session, commitCanvasPlacement } = setup({
        allowed: false,
      })

      await expect(dispatch.sendTurn('hi', [], [], [], meta())).resolves.toBe(
        'withdrawn',
      )
      expect(session.sendMessage).not.toHaveBeenCalled()
      expect(commitCanvasPlacement).not.toHaveBeenCalled()
    })

    it('dispatches to the captured origin and cleans up on acceptance', async () => {
      const { dispatch, session, proactive, composerStore } = setup()
      const clear = vi.spyOn(composerStore, 'clearPendingSendDraft')
      const releaseGate = vi.fn()

      await expect(
        dispatch.sendTurn(
          'hi',
          [],
          [],
          [],
          meta(),
          releaseGate,
          undefined,
          workflow,
        ),
      ).resolves.toBe('sent')

      const args = session.sendMessage.mock.calls[0]
      expect(args[0]).toBe('hi')
      expect(args[4]?.()).toBe('wf-1')
      expect(args[5]).toBe('send-1')
      expect(args.slice(7)).toEqual(['workflows/a.json', 'tab-a'])
      expect(releaseGate).toHaveBeenCalledOnce()
      expect(clear).toHaveBeenCalledWith('send-1')
      expect(proactive.accepted).toHaveBeenCalledWith('scope-1')
      expect(proactive.refresh).toHaveBeenCalledOnce()
    })

    it('reports a failed send', async () => {
      const { dispatch } = setup({
        sendMessage: vi.fn<SendMessage>(async () => false),
      })

      await expect(dispatch.sendTurn('hi', [], [], [], meta())).resolves.toBe(
        'failed',
      )
    })

    it('emits message-sent telemetry once, at dispatch', async () => {
      const sendMessage = vi.fn<SendMessage>(async (...args) => {
        dispatch.reportDispatched(args[5], 'wf-1', undefined)
        dispatch.reportDispatched(args[5], 'wf-1', undefined)
        return true
      })
      const { dispatch } = setup({ sendMessage })

      await dispatch.sendTurn('hi', [], [], [], meta())
      dispatch.reportDispatched('send-1', 'wf-1', undefined)

      expect(telemetry.trackAgentMessageSent).toHaveBeenCalledOnce()
      expect(telemetry.trackAgentMessageSent).toHaveBeenCalledWith(
        expect.objectContaining({
          client_message_id: 'send-1',
          thread_id: 'thread-1',
          workflow_id: 'wf-1',
          canvas_cleared_since_last_send: false,
        }),
      )
    })
  })

  describe('background acceptance', () => {
    it('remembers the chat only if the workflow has not moved on since the send', async () => {
      const sendMessage = vi.fn<SendMessage>(async () => {
        dispatch.acceptBackgroundTurn(receipt(), 'hi', 'wf-1', 'send-1')
        return true
      })
      const { dispatch, openChats, history, refreshHistory } = setup({
        sendMessage,
      })
      const version = openChats.versionFor('wf-1')
      const rememberIfCurrent = vi.spyOn(openChats, 'rememberIfCurrent')
      const rememberSession = vi.spyOn(history, 'rememberSession')

      await dispatch.sendTurn('hi', [], [], [], meta())

      expect(rememberIfCurrent).toHaveBeenCalledWith(
        'wf-1',
        'thread-2',
        version,
      )
      expect(rememberSession).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'thread-2', workflowId: 'wf-1' }),
      )
      expect(refreshHistory).toHaveBeenCalledWith('none')
    })

    it('remembers the chat unconditionally without a recorded send', () => {
      const { dispatch, openChats } = setup()
      const remember = vi.spyOn(openChats, 'remember')

      dispatch.acceptBackgroundTurn(receipt(), 'hi', 'wf-1', 'unknown')

      expect(remember).toHaveBeenCalledWith('wf-1', 'thread-2')
    })

    it('ignores acceptance of a deleted chat', () => {
      const { dispatch, history, refreshHistory } = setup()
      vi.spyOn(history, 'isDeleted').mockReturnValue(true)

      dispatch.acceptBackgroundTurn(receipt(), 'hi', 'wf-1', 'send-1')

      expect(refreshHistory).not.toHaveBeenCalled()
    })
  })

  describe('dispatchRetry', () => {
    it('re-sends the recorded payload and releases assets once the send is gone', async () => {
      const { dispatch, session, composerStore } = setup()
      const release = vi.spyOn(composerStore, 'releaseRetainedAssets')

      await dispatch.dispatchRetry('retry-1', {
        rawText: 'again',
        sentAttachments: [],
        sentTags: [],
        workflowReferences: [],
        targetTabPath: 'workflows/a.json',
        targetTabInstanceId: 'tab-a',
        origin: { kind: 'thread', threadId: 'thread-1' },
      } as never)

      const args = session.sendMessage.mock.calls[0]
      expect(args[0]).toBe('again')
      expect(args[5]).toBe('retry-1')
      expect(args.slice(7)).toEqual(['workflows/a.json', 'tab-a'])
      expect(release).toHaveBeenCalledWith(pendingAssetOwnerKey('retry-1'))
    })
  })

  describe('stop', () => {
    it('withdraws a held submission on the current chat instead of stopping', () => {
      const { dispatch, session, composerStore, withdrawSubmission } = setup({
        held: true,
      })
      const snapshot: GateHoldSnapshot = {
        prompt: { text: 'held', references: [] },
        attachments: [],
        nodes: [],
        targetInstanceId: 'tab-a',
        promptOrigin: 'typed',
        starterPrompt: null,
      }
      vi.spyOn(composerStore, 'cancelGateHold').mockReturnValue({
        id: 1,
        clientMessageId: 'send-1',
        snapshot,
        revision: 3,
      })

      dispatch.stop('button')

      expect(withdrawSubmission).toHaveBeenCalledWith('send-1', snapshot, 3)
      expect(session.stopTurn).not.toHaveBeenCalled()
    })

    it('stops the running turn otherwise', () => {
      const { dispatch, session } = setup()

      dispatch.stop('button')

      expect(session.stopTurn).toHaveBeenCalledWith('button')
    })
  })

  describe('approvals', () => {
    function shownApproval(conversationStore: {
      approvalShownAt: (askId: string) => number | undefined
      approvalTurnId: (askId: string) => string | undefined
      askKind: (askId: string) => string | undefined
    }) {
      vi.spyOn(conversationStore, 'approvalShownAt').mockReturnValue(1000)
      vi.spyOn(conversationStore, 'approvalTurnId').mockReturnValue('turn-1')
      vi.spyOn(conversationStore, 'askKind').mockReturnValue('runApproval')
    }

    it('records a run decision once the answer is accepted', async () => {
      const { dispatch, session, conversationStore } = setup()
      shownApproval(conversationStore)

      await dispatch.answer('ask-1', { selected: ['run'] })

      expect(session.answerAsk).toHaveBeenCalledWith(
        'ask-1',
        { selected: ['run'] },
        expect.any(Function),
      )
      expect(telemetry.trackAgentRunApprovalResolved).toHaveBeenCalledWith(
        expect.objectContaining({
          ask_id: 'ask-1',
          turn_id: 'turn-1',
          decision: 'run',
        }),
      )
    })

    it('records nothing when the answer is not accepted, and reports a failed request', async () => {
      const { dispatch, session, conversationStore } = setup()
      shownApproval(conversationStore)
      session.answerAsk.mockImplementation(async (_id, _answer, onFailed) => {
        onFailed?.()
        return false
      })

      await dispatch.answer('ask-1', { selected: ['cancel'] })

      expect(telemetry.trackAgentRunApprovalResolved).not.toHaveBeenCalled()
      expect(telemetry.trackAgentRunApprovalAnswerFailed).toHaveBeenCalledWith({
        ask_id: 'ask-1',
        turn_id: 'turn-1',
      })
    })

    it('records an open-workflow decision only after the workflow opens', async () => {
      const { dispatch, conversationStore, openWorkflow } = setup()
      shownApproval(conversationStore)
      openWorkflow.mockResolvedValueOnce(false)

      await dispatch.openApprovalWorkflow('ask-1', 'wf-1', 'A')
      expect(telemetry.trackAgentRunApprovalResolved).not.toHaveBeenCalled()

      await dispatch.openApprovalWorkflow('ask-1', 'wf-1', 'A')
      expect(openWorkflow).toHaveBeenLastCalledWith({
        workflow_id: 'wf-1',
        name: 'A',
      })
      expect(telemetry.trackAgentRunApprovalResolved).toHaveBeenCalledWith(
        expect.objectContaining({ decision: 'open_workflow' }),
      )
    })

    it('emits approval-shown once per ask', () => {
      const { dispatch, conversationStore } = setup()
      vi.spyOn(conversationStore, 'recordApprovalShown')
        .mockReturnValueOnce(true)
        .mockReturnValueOnce(false)

      dispatch.approvalShown('ask-1', 'turn-1', 'wf-1')
      dispatch.approvalShown('ask-1', 'turn-1', 'wf-1')

      expect(telemetry.trackAgentRunApprovalShown).toHaveBeenCalledOnce()
    })
  })
})
