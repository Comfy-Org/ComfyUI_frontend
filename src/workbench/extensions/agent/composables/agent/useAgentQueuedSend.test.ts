import { render } from '@testing-library/vue'
import { assert, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'

import { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { blankGraph } from '@/scripts/defaultGraph'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import type { PendingSendFailure } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { useAgentPromptQueueStore } from '@/workbench/extensions/agent/stores/agent/agentPromptQueueStore'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'

import type { DraftSendOutcome } from './useAgentDraftSubmission'
import { useAgentQueuedSend } from './useAgentQueuedSend'

vi.mock(import('@/platform/distribution/types'), () => ({ isCloud: true }))

type Options = Parameters<typeof useAgentQueuedSend>[0]

function openSavedTab(path: string, graphId: string): ComfyWorkflow {
  const tab = new ComfyWorkflow({ path, modified: 1, size: 1 })
  tab.originalContent = JSON.stringify({ ...blankGraph, id: graphId })
  useWorkflowStore().attachWorkflow(tab)
  useWorkflowStore().openWorkflowsInBackground({ right: [path] })
  return tab
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function setup({
  busy = false,
  ready = true,
  retryAllowed = true,
  savingReference = false,
  sendOutcome = 'sent',
  declined = false,
}: {
  busy?: boolean
  ready?: boolean
  retryAllowed?: boolean
  savingReference?: boolean
  sendOutcome?: DraftSendOutcome
  declined?: boolean
} = {}) {
  const isBusy = ref(busy)
  const currentChatReady = ref(ready)
  const draftGeneration = ref(0)
  const draftKey = ref('thread:thread-1')
  const sendTurn = vi.fn<Options['dispatch']['sendTurn']>(
    async () => sendOutcome,
  )
  const dispatchRetry = vi.fn<Options['dispatch']['dispatchRetry']>(
    async () => {},
  )
  const submitDraft = vi.fn<Options['submitDraft']>(async () => true)
  const ensureRetryAllowed = vi.fn(async () => retryAllowed)
  const drafts = {
    chatDrafts: { draftGeneration, draftKey },
    activeBlankChatTabPath: ref<string | null>(null),
    holdPendingSend: vi.fn(),
    releasePendingSendUnlessHeld: vi.fn(),
    transferPendingSend: vi.fn(),
  }
  const savingReferenceFor = vi.fn(() => savingReference)
  const deferCapture = vi.fn()

  let queued: ReturnType<typeof useAgentQueuedSend> | undefined
  const { unmount } = render(
    defineComponent({
      setup() {
        queued = useAgentQueuedSend({
          dispatch: { sendTurn, dispatchRetry },
          drafts: drafts as unknown as Options['drafts'],
          submitDraft,
          ensureRetryAllowed,
          takeConsentDeclined: () => declined,
          isBusy: () => isBusy.value,
          currentChatReady,
          selectedTargetPath: () => 'workflows/selected.json',
          savingReferenceFor,
          deferCapture,
        })
        return () => null
      },
    }),
  )
  assert.exists(queued)
  return {
    queued,
    queue: useAgentPromptQueueStore(),
    conversationStore: useAgentConversationStore(),
    isBusy,
    currentChatReady,
    draftGeneration,
    sendTurn,
    dispatchRetry,
    submitDraft,
    ensureRetryAllowed,
    drafts,
    savingReferenceFor,
    deferCapture,
    unmount,
  }
}

function failedSend(
  conversationStore: ReturnType<typeof useAgentConversationStore>,
  failure: PendingSendFailure = {
    kind: 'network',
    message: 'offline',
    retryable: true,
  },
  workspaceId: string | null = null,
) {
  conversationStore.startPendingSend({
    clientMessageId: 'send-1',
    origin: { kind: 'thread', threadId: 'thread-1' },
    workspaceId,
    text: 'make a cat',
    attachments: [],
    tags: [],
    workflowReferences: [],
  })
  conversationStore.failPendingSend('send-1', failure)
}

describe('useAgentQueuedSend', () => {
  describe('queued sends', () => {
    it('submits the composer draft directly while idle', async () => {
      const { queued, submitDraft, sendTurn } = setup()

      queued.handleComposerSend('hello', [])
      await flush()

      expect(submitDraft).toHaveBeenCalledWith('hello', [], [])
      expect(sendTurn).not.toHaveBeenCalled()
    })

    it('queues while busy and dispatches the item through sendTurn once idle', async () => {
      const { queued, queue, isBusy, sendTurn, submitDraft, drafts } = setup({
        busy: true,
      })

      queued.handleComposerSend('queued prompt', [])
      await flush()
      expect(sendTurn).not.toHaveBeenCalled()
      expect(queue.count).toBe(1)

      isBusy.value = false
      await flush()

      expect(submitDraft).not.toHaveBeenCalled()
      expect(sendTurn).toHaveBeenCalledOnce()
      const [text, , , , meta] = sendTurn.mock.calls[0]
      expect(text).toBe('queued prompt')
      expect(meta).toMatchObject({ inputMethod: 'typed', starterPrompt: null })
      expect(drafts.holdPendingSend).toHaveBeenCalledWith(
        meta.clientMessageId,
        [],
        expect.objectContaining({
          tabPath: 'workflows/selected.json',
          text: 'queued prompt',
        }),
      )
      expect(drafts.releasePendingSendUnlessHeld).toHaveBeenCalledWith(
        meta.clientMessageId,
      )
      expect(queue.runningId).not.toBeNull()

      isBusy.value = true
      await flush()
      isBusy.value = false
      await flush()

      expect(queue.count).toBe(0)
      expect(sendTurn).toHaveBeenCalledOnce()
    })

    it('keeps node tags queued on the original when Save As moves the chat to its copy', async () => {
      const workflows = useWorkflowStore()
      const bindings = useAgentWorkflowTabBindingStore()
      const source = openSavedTab(
        'workflows/Portrait.json',
        '3d4d7f1e-3c8b-4a0a-9a3c-1d2e3f4a5b6c',
      )
      const other = openSavedTab(
        'workflows/Landscape.json',
        '0f1e2d3c-4b5a-4968-8776-655443322110',
      )
      await nextTick()
      bindings.bind('wf-source', source.path)
      useAgentPanelStore().setWorkflowTarget(source)
      const node = { id: '3', title: 'KSampler' }
      const composer = useAgentComposerStore()
      composer.setNodeScope(source.path)
      composer.setNodes([node])
      const { queued, isBusy, sendTurn } = setup({ busy: true })
      queued.handleComposerSend('sharpen this', [])

      const copy = openSavedTab(
        'workflows/Portrait v2.json',
        '9b8a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d',
      )
      await nextTick()
      workflows.reportSavedAs(source, copy)
      isBusy.value = false
      await flush()

      const nodesAt = sendTurn.mock.calls[0][2]
      assert(typeof nodesAt === 'function')
      expect(nodesAt(copy)).toEqual([node])
      expect(nodesAt(other)).toEqual([])
    })

    it('defers the captured selection when queueing', async () => {
      const { queued, deferCapture } = setup({ busy: true })

      queued.handleComposerSend('queued prompt', [])

      expect(deferCapture).toHaveBeenCalledOnce()
    })

    it('holds the item in its own queue when the chat changed during an explicit decline', async () => {
      const { queued, queue, isBusy, sendTurn, draftGeneration } = setup({
        busy: true,
        sendOutcome: 'withdrawn',
        declined: true,
      })
      queue.activateQueue('chat-a')
      sendTurn.mockImplementation(async (...args) => {
        draftGeneration.value += 1
        queue.activateQueue('chat-b')
        expect(args[6]?.()).toBe(false)
        return 'withdrawn'
      })

      queued.handleComposerSend('queued prompt', [])
      isBusy.value = false
      await flush()

      expect(sendTurn).toHaveBeenCalledOnce()
      expect(queue.count).toBe(0)
      queue.activateQueue('chat-a')
      expect(queue.items).toMatchObject([{ text: 'queued prompt', held: true }])
      expect(queue.runningId).toBeNull()
    })

    it('keeps the item eligible when the chat changed without an explicit decline', async () => {
      const { queued, queue, isBusy, sendTurn, draftGeneration } = setup({
        busy: true,
        sendOutcome: 'withdrawn',
      })
      queue.activateQueue('chat-a')
      sendTurn.mockImplementation(async () => {
        draftGeneration.value += 1
        queue.activateQueue('chat-b')
        return 'withdrawn'
      })

      queued.handleComposerSend('queued prompt', [])
      isBusy.value = false
      await flush()

      queue.activateQueue('chat-a')
      expect(queue.items).toMatchObject([{ text: 'queued prompt' }])
      expect(queue.items[0].held).toBeUndefined()
      expect(queue.runningId).toBeNull()
    })

    it('settles a restored running item only after the current chat is ready', async () => {
      const queue = useAgentPromptQueueStore()
      const item = queue.enqueueFromComposer('restored', [], [])
      queue.begin(item.id)
      const { currentChatReady } = setup({ ready: false })
      await flush()
      expect(queue.runningId).toBe(item.id)

      currentChatReady.value = true
      await flush()
      await nextTick()

      expect(queue.runningId).toBeNull()
    })
  })

  describe('pending-send retry', () => {
    it('re-dispatches a failed send under a new client message id', async () => {
      const { queued, conversationStore, drafts, dispatchRetry } = setup()
      failedSend(conversationStore)

      await queued.retryPendingSend('send-1')

      expect(dispatchRetry).toHaveBeenCalledOnce()
      const [retryId, retried] = dispatchRetry.mock.calls[0]
      expect(retryId).not.toBe('send-1')
      expect(retried).toMatchObject({
        clientMessageId: retryId,
        status: 'sending',
        text: 'make a cat',
      })
      expect(drafts.transferPendingSend).toHaveBeenCalledWith(
        'send-1',
        retryId,
        'thread-1',
      )
      expect(conversationStore.getPendingSend('send-1')).toBeUndefined()
    })

    it('ignores a repeated retry of an id that was already retried', async () => {
      const { queued, conversationStore, dispatchRetry } = setup()
      failedSend(conversationStore)

      await queued.retryPendingSend('send-1')
      await queued.retryPendingSend('send-1')

      expect(dispatchRetry).toHaveBeenCalledOnce()
    })

    it.for<[string, PendingSendFailure]>([
      [
        'non-retryable',
        { kind: 'network', message: 'offline', retryable: false },
      ],
      ['disowned', { kind: 'disowned', message: 'disowned' }],
      ['target unavailable', { kind: 'target_unavailable', message: 'gone' }],
      [
        'retry-after in the future',
        {
          kind: 'retry_after',
          message: 'later',
          retryAtMs: Date.now() + 60_000,
        },
      ],
    ])('does not retry a %s failure', async ([, failure]) => {
      const { queued, conversationStore, dispatchRetry, ensureRetryAllowed } =
        setup()
      failedSend(conversationStore, failure)

      await queued.retryPendingSend('send-1')

      expect(ensureRetryAllowed).not.toHaveBeenCalled()
      expect(dispatchRetry).not.toHaveBeenCalled()
    })

    it('does not retry a send that is still sending', async () => {
      const { queued, conversationStore, dispatchRetry } = setup()
      failedSend(conversationStore)
      conversationStore.retryPendingSend('send-1', 'send-1')

      await queued.retryPendingSend('send-1')

      expect(dispatchRetry).not.toHaveBeenCalled()
    })

    it('does not retry a send from another workspace', async () => {
      const { queued, conversationStore, dispatchRetry } = setup()
      failedSend(conversationStore, undefined, 'other-workspace')

      await queued.retryPendingSend('send-1')

      expect(dispatchRetry).not.toHaveBeenCalled()
    })

    it('does not retry while its draft is saving a workflow reference', async () => {
      const { queued, conversationStore, dispatchRetry, savingReferenceFor } =
        setup({ savingReference: true })
      failedSend(conversationStore)

      await queued.retryPendingSend('send-1')

      expect(savingReferenceFor).toHaveBeenCalledWith('thread:thread-1')
      expect(dispatchRetry).not.toHaveBeenCalled()
    })

    it('does not retry while its origin has a live turn', async () => {
      const { queued, conversationStore, dispatchRetry } = setup()
      failedSend(conversationStore)
      vi.spyOn(conversationStore, 'isOriginBusy').mockReturnValue(true)

      await queued.retryPendingSend('send-1')

      expect(dispatchRetry).not.toHaveBeenCalled()
    })

    it('keeps the failed send when the retry prerequisites refuse', async () => {
      const { queued, conversationStore, dispatchRetry, drafts } = setup({
        retryAllowed: false,
      })
      failedSend(conversationStore)

      await queued.retryPendingSend('send-1')

      expect(dispatchRetry).not.toHaveBeenCalled()
      expect(drafts.transferPendingSend).not.toHaveBeenCalled()
      expect(conversationStore.getPendingSend('send-1')?.status).toBe('failed')
    })
  })

  it('retains a withdrawal after remount during admission', async () => {
    const first = setup({ busy: true })
    const gate = deferred<DraftSendOutcome>()
    first.sendTurn.mockReturnValueOnce(gate.promise)
    const composer = useAgentComposerStore()
    composer.setText('queued')
    first.queued.handleComposerSend('queued', [])
    composer.setText('new draft')
    first.isBusy.value = false
    await flush()
    expect(first.sendTurn).toHaveBeenCalledOnce()
    first.unmount()
    const { queue } = setup()
    await flush()
    gate.resolve('withdrawn')
    await flush()
    expect(queue.items).toMatchObject([{ text: 'queued', held: true }])
  })
})
