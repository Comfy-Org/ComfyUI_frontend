import { reportError } from '@comfyorg/telemetry/reportError'
import { watch } from 'vue'

import { paymentRefusalReporting } from '@/workbench/extensions/agent/services/agent/agentAdmissionError'
import { useAgentPromptQueueStore } from '@/workbench/extensions/agent/stores/agent/agentPromptQueueStore'
import type { PromptQueueItem } from '@/workbench/extensions/agent/stores/agent/promptQueueState'
import type { ComposerAttachment } from '@/workbench/extensions/agent/types/composerAttachment'
import type { WorkflowReference } from '@/workbench/extensions/agent/types/workflowReference'

type QueueSendResult =
  | void
  | boolean
  | 'deferred'
  | 'withdrawn'
  | Promise<void | boolean | 'deferred' | 'withdrawn'>

export function useAgentPromptQueue(options: {
  isBusy: () => boolean
  submitDraft: (
    text: string,
    attachments: ComposerAttachment[],
    references?: WorkflowReference[],
  ) => QueueSendResult
  sendItem: (item: PromptQueueItem) => QueueSendResult
  deferCapture: () => void
}) {
  const queue = useAgentPromptQueueStore()
  let pumping = false
  let pumpRequested = false

  type SettledSend =
    | { kind: 'deferred'; id: string }
    | { kind: 'withdrawn'; id: string }

  async function settleStartedSend(
    id: string,
    submitted: QueueSendResult,
  ): Promise<SettledSend | null> {
    let sent: void | boolean | 'deferred' | 'withdrawn'
    try {
      sent = await submitted
    } catch (error) {
      queue.finish(id)
      reportError(
        error,
        paymentRefusalReporting(error) ?? {
          surface: 'agent',
          errorType: 'agent_send_message_failed',
        },
      )
      return null
    }
    if (sent === 'deferred') {
      queue.release(id)
      return { kind: 'deferred', id }
    }
    if (sent === 'withdrawn') {
      queue.withdraw(id)
      return { kind: 'withdrawn', id }
    }
    if (sent === false) {
      const wasActive = queue.runningId === id
      queue.finish(id)
      if (wasActive && options.isBusy()) queue.clearComposerDraft()
    }
    return null
  }

  function currentNextItem(): PromptQueueItem | undefined {
    return queue.nextItem
  }

  async function pump(): Promise<void> {
    if (pumping) {
      pumpRequested = true
      return
    }
    if (options.isBusy() || queue.runningId) return
    const next = currentNextItem()
    if (!next) return
    pumping = true
    queue.begin(next.id)
    queue.markDispatching(next.id, true)
    let settled: SettledSend | null = null
    try {
      settled = await settleStartedSend(next.id, options.sendItem(next))
    } finally {
      queue.markDispatching(next.id, false)
      pumping = false
    }
    if (pumpRequested) {
      pumpRequested = false
      // A withdrawn send means the user declined; a stale request must not
      // start the next prompt and reopen consent straight away.
      // Unless the user already left that chat: its waiting prompts still
      // need their pump.
      if (settled?.kind === 'withdrawn' && queue.hasItem(settled.id)) return
      if (settled === null) await settleActiveAndPump()
      else if (
        settled.kind === 'deferred' &&
        currentNextItem()?.id !== settled.id
      )
        await pump()
      else if (settled.kind === 'withdrawn') await pump()
    }
  }

  async function settleActiveAndPump(): Promise<void> {
    if (options.isBusy()) return
    if (queue.runningId && !queue.isDispatching(queue.runningId))
      queue.finish(queue.runningId)
    await pump()
  }

  // The panel that started the request may have unmounted before it failed.
  // Let the current panel resume the queue using its own busy state.
  queue.onDispatchFailed(() => void pump())

  watch(
    () => queue.editingId,
    (editingId, previous) => {
      if (previous !== null && editingId === null) void pump()
    },
  )

  function handleComposerSend(
    text: string,
    attachments: ComposerAttachment[],
    references: WorkflowReference[] = [],
  ): void {
    if (queue.editingId) {
      queue.submitEdit(text, attachments, references)
      void pump()
      return
    }
    const item = queue.enqueueFromComposer(text, attachments, references)
    if (
      !options.isBusy() &&
      !queue.runningId &&
      queue.nextItem?.id === item.id
    ) {
      queue.begin(item.id)
      void settleStartedSend(
        item.id,
        options.submitDraft(text, attachments, references),
      )
      return
    }
    queue.clearComposerDraft()
    options.deferCapture()
    void pump()
  }

  return { handleComposerSend, settleActiveAndPump }
}
