import { render } from '@testing-library/vue'
import { assert, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'

import { useAgentChatHistoryStore } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'

import { pendingAssetOwnerKey } from './useAgentDraftSubmission'
import { useAgentDraftReconciliation } from './useAgentDraftReconciliation'

vi.mock(import('@/platform/auth/composables/useCurrentUser'))

type Handler<T> = (payload: T) => void

function captureHook<T>() {
  const state: { handler?: Handler<T>; off: ReturnType<typeof vi.fn> } = {
    off: vi.fn()
  }
  const register = vi.fn((handler: Handler<T>) => {
    state.handler = handler
    return { off: state.off }
  })
  return { state, register }
}

function setup({ threadId = null }: { threadId?: string | null } = {}) {
  const composerStore = useAgentComposerStore()
  const conversationStore = useAgentConversationStore()
  const history = useAgentChatHistoryStore()

  const reconciled = captureHook<readonly string[]>()
  const hydrated = captureHook<{
    threadId: string
    userTurns: Parameters<typeof composerStore.reconcilePendingSendDraft>[1]
  }>()
  const bound = captureHook<{
    clientMessageIds: readonly string[]
    threadId: string
    acceptedTurnId: string
  }>()
  const preview = captureHook<{ id: string; previewUrl: string }>()
  vi.spyOn(conversationStore, 'onPendingSendsReconciled').mockImplementation(
    reconciled.register as never
  )
  vi.spyOn(conversationStore, 'onTranscriptHydrated').mockImplementation(
    hydrated.register as never
  )
  vi.spyOn(conversationStore, 'onBlankChatFailuresBound').mockImplementation(
    bound.register as never
  )
  vi.spyOn(composerStore, 'onAssetPreviewUpdated').mockImplementation(
    preview.register as never
  )

  const threadIdRef = ref<string | null>(threadId)
  const rekeySavingReference = vi.fn()
  const cancelUpload = vi.fn()
  let reconciliation: ReturnType<typeof useAgentDraftReconciliation> | undefined
  const { unmount } = render(
    defineComponent({
      setup() {
        reconciliation = useAgentDraftReconciliation({
          threadId: threadIdRef,
          rekeySavingReference,
          cancelUpload
        })
        return () => null
      }
    })
  )
  assert.exists(reconciliation)
  return {
    reconciliation,
    composerStore,
    conversationStore,
    history,
    hooks: { reconciled, hydrated, bound, preview },
    rekeySavingReference,
    cancelUpload,
    unmount
  }
}

describe('useAgentDraftReconciliation', () => {
  describe('store subscriptions', () => {
    it('releases the draft backup and retained assets of reconciled sends', () => {
      const { composerStore, hooks } = setup()
      const clear = vi.spyOn(composerStore, 'clearPendingSendDraft')
      const release = vi.spyOn(composerStore, 'releaseRetainedAssets')

      hooks.reconciled.state.handler?.(['send-1', 'send-2'])

      expect(clear.mock.calls).toEqual([['send-1'], ['send-2']])
      expect(release.mock.calls).toEqual([
        [pendingAssetOwnerKey('send-1')],
        [pendingAssetOwnerKey('send-2')]
      ])
    })

    it('reconciles pending-send drafts against a hydrated transcript', () => {
      const { composerStore, hooks } = setup()
      const reconcile = vi
        .spyOn(composerStore, 'reconcilePendingSendDraft')
        .mockImplementation(() => {})

      hooks.hydrated.state.handler?.({ threadId: 'thread-1', userTurns: [] })

      expect(reconcile).toHaveBeenCalledWith('thread-1', [])
    })

    it('rebinds blank-chat failure drafts to the accepted thread', () => {
      const { composerStore, hooks } = setup()
      const rebind = vi
        .spyOn(composerStore, 'rebindPendingSendDrafts')
        .mockImplementation(() => {})

      hooks.bound.state.handler?.({
        clientMessageIds: ['send-1'],
        threadId: 'thread-1',
        acceptedTurnId: 'turn-1'
      })

      expect(rebind).toHaveBeenCalledWith(['send-1'], 'thread-1', 'turn-1')
    })

    it('forwards upload previews to pending attachments', () => {
      const { conversationStore, hooks } = setup()
      const update = vi
        .spyOn(conversationStore, 'updatePendingAttachmentPreview')
        .mockImplementation(() => {})

      hooks.preview.state.handler?.({ id: 'asset-1', previewUrl: 'blob:1' })

      expect(update).toHaveBeenCalledWith('asset-1', 'blob:1')
    })

    it('registers each subscription once and releases them all on unmount', () => {
      const { hooks, unmount } = setup()
      for (const hook of Object.values(hooks))
        expect(hook.register).toHaveBeenCalledTimes(1)

      unmount()

      for (const hook of Object.values(hooks))
        expect(hook.state.off).toHaveBeenCalledTimes(1)
    })
  })

  describe('pending-send resources', () => {
    it('retains assets only when the held send has attachments', () => {
      const { reconciliation, composerStore } = setup()
      const retain = vi.spyOn(composerStore, 'retainAssets')
      const hold = vi
        .spyOn(composerStore, 'holdPendingSendDraft')
        .mockImplementation(() => {})

      reconciliation.holdPendingSend('send-1', [], { text: 'a' })
      reconciliation.holdPendingSend('send-2', ['asset-1'], { text: 'b' })

      expect(retain.mock.calls).toEqual([
        [pendingAssetOwnerKey('send-2'), ['asset-1']]
      ])
      expect(hold.mock.calls).toEqual([
        ['send-1', { text: 'a' }],
        ['send-2', { text: 'b' }]
      ])
    })

    it('keeps resources while the conversation still holds the send', () => {
      const { reconciliation, composerStore, conversationStore } = setup()
      const release = vi.spyOn(composerStore, 'releaseRetainedAssets')
      const getPendingSend = vi.spyOn(conversationStore, 'getPendingSend')

      getPendingSend.mockReturnValueOnce({} as never)
      reconciliation.releasePendingSendUnlessHeld('send-1')
      expect(release).not.toHaveBeenCalled()

      getPendingSend.mockReturnValueOnce(undefined)
      reconciliation.releasePendingSendUnlessHeld('send-1')
      expect(release).toHaveBeenCalledWith(pendingAssetOwnerKey('send-1'))
    })

    it('moves the draft backup and retained assets to the retry send', () => {
      const { reconciliation, composerStore } = setup()
      const transferDraft = vi
        .spyOn(composerStore, 'transferPendingSendDraft')
        .mockImplementation(() => {})
      const transferAssets = vi.spyOn(composerStore, 'transferRetainedAssets')

      reconciliation.transferPendingSend('send-1', 'send-2', 'thread-1')

      expect(transferDraft).toHaveBeenCalledWith('send-1', 'send-2', 'thread-1')
      expect(transferAssets).toHaveBeenCalledWith(
        pendingAssetOwnerKey('send-1'),
        pendingAssetOwnerKey('send-2')
      )
    })

    it('takes the send out of the conversation before releasing it', () => {
      const { reconciliation, composerStore, conversationStore } = setup()
      const order: string[] = []
      vi.spyOn(conversationStore, 'takePendingSend').mockImplementation(() => {
        order.push('take')
        return undefined
      })
      vi.spyOn(composerStore, 'clearPendingSendDraft').mockImplementation(() =>
        order.push('clear')
      )
      vi.spyOn(composerStore, 'releaseRetainedAssets').mockImplementation(() =>
        order.push('release')
      )

      reconciliation.discardPendingSend('send-1')

      expect(order).toEqual(['take', 'clear', 'release'])
    })
  })

  describe('blank-chat transitions', () => {
    it('rekeys the blank draft and its saving reference to the accepted thread', () => {
      const { reconciliation, rekeySavingReference } = setup()

      reconciliation.rekeyBlankDraft('blank-1', 'thread-1')

      expect(rekeySavingReference).toHaveBeenCalledWith(
        'blank-1',
        'thread:thread-1'
      )
    })

    it('promotes a provisional title onto the accepted thread once', () => {
      const { reconciliation, history } = setup()
      const rename = vi.spyOn(history, 'rename').mockImplementation(() => {})
      reconciliation.provisionalTitles.value.set('blank-1', 'My title')

      reconciliation.promoteProvisionalTitle('blank-1', 'thread-1')
      reconciliation.promoteProvisionalTitle('blank-1', 'thread-1')

      expect(rename.mock.calls).toEqual([['thread-1', 'My title']])
      expect(reconciliation.provisionalTitles.value.has('blank-1')).toBe(false)
    })

    it('keeps the provisional title while the blank chat still has a pending send', () => {
      const { reconciliation, conversationStore } = setup()
      const blankChatId = conversationStore.activeBlankChatId
      reconciliation.provisionalTitles.value.set(blankChatId, 'Typed title')
      const hasPending = vi.spyOn(
        conversationStore,
        'hasPendingSendForBlankChat'
      )

      hasPending.mockReturnValueOnce(true)
      reconciliation.dropProvisionalTitleUnlessPending()
      expect(reconciliation.provisionalTitles.value.get(blankChatId)).toBe(
        'Typed title'
      )

      hasPending.mockReturnValueOnce(false)
      reconciliation.dropProvisionalTitleUnlessPending()
      expect(reconciliation.provisionalTitles.value.has(blankChatId)).toBe(
        false
      )
    })

    it('leaves a thread composer alone when a new chat starts', () => {
      const { reconciliation, conversationStore, cancelUpload } = setup({
        threadId: 'thread-1'
      })
      const discard = vi.spyOn(conversationStore, 'discardFailedPendingSends')

      reconciliation.discardBlankComposerBeforeNewChat()

      expect(discard).not.toHaveBeenCalled()
      expect(cancelUpload).not.toHaveBeenCalled()
    })

    it('discards failed blank sends and releases their resources before a new chat', () => {
      const { reconciliation, conversationStore, composerStore } = setup()
      vi.spyOn(conversationStore, 'blankChatIdForTab').mockReturnValue(
        conversationStore.activeBlankChatId
      )
      vi.spyOn(conversationStore, 'discardFailedPendingSends').mockReturnValue([
        'send-1'
      ])
      const release = vi.spyOn(composerStore, 'releaseRetainedAssets')

      reconciliation.discardBlankComposerBeforeNewChat()

      expect(release).toHaveBeenCalledWith(pendingAssetOwnerKey('send-1'))
    })
  })
})
