import type { AgentAnswerRequest } from '@comfyorg/ingest-types'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { useTelemetry } from '@comfyorg/telemetry'
import type {
  AgentCanvasEmptiedBy,
  AgentMessageSentMetadata,
  AgentRunApprovalDecision,
  AgentStopMethod
} from '@comfyorg/telemetry/types'
import { useEventListener } from '@vueuse/core'
import { onScopeDispose, toRaw } from 'vue'
import { useI18n } from 'vue-i18n'

import { onGraphIntent } from '@/lib/litegraph/src/graphIntents'
import { trackHostProactiveGreetingMessage } from '@/platform/telemetry/providers/host/HostTelemetrySink'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import type { AgentCanvasStaleCause } from '@/workbench/extensions/agent/crdt/agentCrdtStatus'
import type { AgentTurnReceipt } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { toTurnId } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import type { DraftSnapshot } from '@/workbench/extensions/agent/services/agent/agentRestClient'
import { useAgentChatHistoryStore } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentOpenChatsStore } from '@/workbench/extensions/agent/stores/agent/agentOpenChatsStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { useAgentRunModeStore } from '@/workbench/extensions/agent/stores/agent/agentRunModeStore'
import type { ComposerAttachment } from '@/workbench/extensions/agent/types/composerAttachment'
import type { WorkflowReference } from '@/workbench/extensions/agent/types/workflowReference'
import { deriveSessionTitle } from '@/workbench/extensions/agent/utils/sessionTitle'

import type { SelectedNode } from './useCanvasSelection'
import { pendingAssetOwnerKey } from './useAgentDraftSubmission'
import type {
  DraftSendOutcome,
  SubmissionMeta,
  useAgentDraftSubmission
} from './useAgentDraftSubmission'
import type { useAgentNodeReferences } from './useAgentNodeReferences'
import type { useAgentOnboardingPresentation } from './useAgentOnboardingPresentation'
import type { TurnOrigin, useAgentSession } from './useAgentSession'
import type { useAgentSubmissionPrerequisites } from './useAgentSubmissionPrerequisites'
import type { useAgentWorkflowNavigation } from './useAgentWorkflowNavigation'
import type { useAgentWorkflowResolver } from './useAgentWorkflowResolver'
import { useAutoModeRunApprovals } from './useAutoModeRunApprovals'

type AgentSession = ReturnType<typeof useAgentSession>
type RetriedSend = NonNullable<
  ReturnType<ReturnType<typeof useAgentConversationStore>['getPendingSend']>
>

interface AgentTurnDispatchOptions {
  session: Pick<
    AgentSession,
    'threadId' | 'sendMessage' | 'stopTurn' | 'answerAsk'
  >
  prerequisites: Pick<
    ReturnType<typeof useAgentSubmissionPrerequisites>,
    'ensureSendAllowed' | 'sendWithFundsRecheck'
  >
  proactive: ReturnType<typeof useAgentOnboardingPresentation>['proactive']
  nodeReferences: Pick<
    ReturnType<typeof useAgentNodeReferences>,
    'resolveSendSelection'
  >
  resolver: Pick<
    ReturnType<typeof useAgentWorkflowResolver>,
    'cloudIdFor' | 'boundOrOpenWorkflowFor'
  >
  originWorkflow: (origin: TurnOrigin) => ComfyWorkflow | undefined
  openWorkflow: ReturnType<
    typeof useAgentWorkflowNavigation
  >['enqueueActiveTab']
  canvasStaleCause: (workflowId: string | null) => AgentCanvasStaleCause | null
  commitCanvasPlacement: () => void
  refreshHistory: (reportFailure: 'none') => Promise<unknown>
  heldOnCurrentChat: () => boolean
  withdrawSubmission: ReturnType<
    typeof useAgentDraftSubmission
  >['withdrawSubmission']
}

function rootNodeCount(content: Record<string, unknown>): number | null {
  const { nodes } = content
  return Array.isArray(nodes) ? nodes.length : null
}

function runApprovalDecision(
  answer: AgentAnswerRequest
): 'run' | 'cancel' | undefined {
  if (answer.selected.length !== 1 || answer.other_text) return undefined
  const [choice] = answer.selected
  return choice === 'run' || choice === 'cancel' ? choice : undefined
}

function pendingSendTurnOrigin(
  retried: Pick<RetriedSend, 'targetTabPath' | 'targetTabInstanceId'>
): TurnOrigin {
  if (retried.targetTabPath)
    return {
      tabPath: retried.targetTabPath,
      tabInstanceId: retried.targetTabInstanceId ?? undefined
    }
  if (retried.targetTabInstanceId)
    return { tabPath: '', tabInstanceId: retried.targetTabInstanceId }
  return null
}

/**
 * Sends, retries and stops Agent turns and answers run approvals on top of
 * `useAgentSession`.
 */
export function useAgentTurnDispatch({
  session,
  prerequisites,
  proactive,
  nodeReferences,
  resolver,
  originWorkflow,
  openWorkflow,
  canvasStaleCause,
  commitCanvasPlacement,
  refreshHistory,
  heldOnCurrentChat,
  withdrawSubmission
}: AgentTurnDispatchOptions) {
  const { t } = useI18n()
  const composerStore = useAgentComposerStore()
  const conversationStore = useAgentConversationStore()
  const history = useAgentChatHistoryStore()
  const openChats = useAgentOpenChatsStore()
  const agentPanelStore = useAgentPanelStore()
  const runModeStore = useAgentRunModeStore()
  const workflowStore = useWorkflowStore()

  const pendingTelemetry = new Map<string, AgentMessageSentMetadata>()
  const pendingSendChatVersions = new Map<
    string,
    { workflowId: string | undefined; version: number }
  >()
  const emptiedByTabIds = new Map<string, AgentCanvasEmptiedBy>()
  const lastRemovalByTabIds = new Map<string, AgentCanvasEmptiedBy>()

  useEventListener(
    api,
    'graphChanged',
    (event: CustomEvent<ComfyWorkflowJSON>) => {
      const tabId = workflowStore.activeWorkflow?.instanceId
      if (tabId === undefined) return
      const removal = lastRemovalByTabIds.get(tabId)
      lastRemovalByTabIds.delete(tabId)
      if ((rootNodeCount(event.detail) ?? 0) > 0) emptiedByTabIds.delete(tabId)
      else if (removal !== undefined) emptiedByTabIds.set(tabId, removal)
    }
  )
  onScopeDispose(
    onGraphIntent((event) => {
      const active = workflowStore.activeWorkflow
      const root = useApp().rootGraphOrUndefined
      if (!active || !root) return
      let onScreenRoot = false
      if (event.type === 'clear')
        onScreenRoot = event.nodeIds.length > 0 && event.graphId === root.id
      else if (event.type === 'remove_node')
        onScreenRoot = toRaw(event.graph) === toRaw(root)
      if (!onScreenRoot) return
      lastRemovalByTabIds.set(
        active.instanceId,
        event.source === 'local'
          ? 'local'
          : event.source === 'agent-remote'
            ? 'agent'
            : active.changeTracker._restoringState
              ? 'undo_redo'
              : 'load'
      )
    })
  )

  function liveCanvasNodeCount(
    target: ComfyWorkflow | null | undefined
  ): number | null {
    const active = workflowStore.activeWorkflow
    if (!target || target.path !== active?.path || !useApp().isGraphReady)
      return null
    return useApp().rootGraphOrUndefined?.nodes.length ?? null
  }

  function reportDispatched(
    clientMessageId: string | undefined,
    workflowId: string | null,
    draft: DraftSnapshot | undefined
  ): void {
    if (clientMessageId === undefined) return
    const metadata = pendingTelemetry.get(clientMessageId)
    if (!metadata) return
    pendingTelemetry.delete(clientMessageId)
    const target =
      workflowId === null ? null : resolver.boundOrOpenWorkflowFor(workflowId)
    const emptiedBy = target
      ? emptiedByTabIds.get(target.instanceId)
      : undefined
    emptiedByTabIds.clear()
    lastRemovalByTabIds.clear()
    const dispatchedMetadata = {
      ...metadata,
      workflow_id: workflowId,
      canvas_stale_cause: canvasStaleCause(workflowId),
      canvas_node_count: draft ? rootNodeCount(draft.content) : null,
      canvas_live_node_count: liveCanvasNodeCount(target),
      canvas_cleared_since_last_send: emptiedBy === 'local',
      ...(emptiedBy !== undefined && { canvas_emptied_by: emptiedBy })
    }
    if (!trackHostProactiveGreetingMessage(dispatchedMetadata))
      useTelemetry()?.trackAgentMessageSent(dispatchedMetadata)
  }

  function recordSendChatVersion(
    clientMessageId: string,
    workflow: ComfyWorkflow | undefined
  ): void {
    const workflowId = workflow ? resolver.cloudIdFor(workflow) : undefined
    pendingSendChatVersions.set(clientMessageId, {
      workflowId,
      version: workflowId === undefined ? 0 : openChats.versionFor(workflowId)
    })
  }

  function acceptBackgroundTurn(
    ack: AgentTurnReceipt,
    text: string,
    workflowId: string | undefined,
    sendId: string
  ): void {
    if (history.isDeleted(ack.thread_id)) return
    if (workflowId !== undefined) {
      const recorded = pendingSendChatVersions.get(sendId)
      if (recorded === undefined) openChats.remember(workflowId, ack.thread_id)
      else {
        const expectedVersion =
          recorded.workflowId === workflowId ? recorded.version : 0
        openChats.rememberIfCurrent(workflowId, ack.thread_id, expectedVersion)
      }
    }
    history.rememberSession({
      id: ack.thread_id,
      title:
        deriveSessionTitle([
          { id: toTurnId(ack.message_id), role: 'user', text }
        ]) || t('agent.untitledChat'),
      updatedAt: Date.now(),
      titleSource: 'fallback',
      workflowId: ack.workflow_id
    })
    void refreshHistory('none')
  }

  function proactiveAttribution() {
    return (
      proactive.attribution.value && {
        proactive_greeting: { ...proactive.attribution.value }
      }
    )
  }

  function recordSendTelemetry(
    originThreadId: string | null,
    attachmentsCount: number,
    nodesCount: number,
    meta: SubmissionMeta
  ): void {
    pendingTelemetry.set(meta.clientMessageId, {
      attachment_count: attachmentsCount,
      node_tag_count: nodesCount,
      skill_count: meta.skillCount,
      thread_id: originThreadId,
      workflow_id: null,
      client_message_id: meta.clientMessageId,
      input_method: meta.inputMethod,
      starter_prompt_id: meta.starterPrompt?.id ?? null,
      starter_prompt_click_id: meta.starterPrompt?.clickId ?? null,
      canvas_stale_cause: null,
      canvas_node_count: null,
      canvas_live_node_count: null,
      canvas_cleared_since_last_send: false,
      ...proactiveAttribution()
    })
  }

  function recordRetryTelemetry(
    retryClientMessageId: string,
    retried: RetriedSend
  ): void {
    const starter = retried.starterPrompt
    pendingTelemetry.set(retryClientMessageId, {
      attachment_count: retried.sentAttachments.length,
      node_tag_count: retried.sentTags.length,
      skill_count: retried.skillReference ? 1 : 0,
      thread_id:
        retried.origin.kind === 'thread' ? retried.origin.threadId : null,
      workflow_id: null,
      client_message_id: retryClientMessageId,
      input_method: retried.inputMethod ?? 'typed',
      starter_prompt_id: starter ? starter.id : null,
      starter_prompt_click_id: starter ? starter.clickId : null,
      canvas_stale_cause: null,
      canvas_node_count: null,
      canvas_live_node_count: null,
      canvas_cleared_since_last_send: false,
      ...proactiveAttribution()
    })
  }

  function forgetDispatch(clientMessageId: string): void {
    pendingTelemetry.delete(clientMessageId)
    pendingSendChatVersions.delete(clientMessageId)
  }

  function acceptedHandler(
    clientMessageId: string,
    sentUsageScope: typeof proactive.scope.value,
    onAccepted: () => void
  ): () => void {
    return () => {
      composerStore.clearPendingSendDraft(clientMessageId)
      proactive.accepted(sentUsageScope)
      onAccepted()
    }
  }

  /** Captures the turn's origin and selection, then dispatches it once. */
  async function sendTurn(
    text: string,
    attachments: ComposerAttachment[],
    nodes: SelectedNode[] | ((target: ComfyWorkflow | null) => SelectedNode[]),
    references: WorkflowReference[],
    meta: SubmissionMeta,
    releaseGate?: () => void,
    isCurrent: () => boolean = () => true,
    stagedTarget?: ComfyWorkflow,
    dismissAsk = false
  ): Promise<DraftSendOutcome> {
    const submissionId = composerStore.gateHold?.id
    try {
      if (
        !(await prerequisites.ensureSendAllowed(
          submissionId,
          meta.clientMessageId,
          isCurrent
        ))
      )
        return 'withdrawn'
      const originThreadId = session.threadId.value
      const targetWorkflow =
        stagedTarget ?? agentPanelStore.selectedWorkflow ?? null
      const targetTabPath = targetWorkflow?.path ?? null
      const targetTabInstanceId = targetWorkflow?.instanceId ?? null
      const turnOrigin: TurnOrigin =
        targetTabPath === null
          ? null
          : {
              tabPath: targetTabPath,
              tabInstanceId: targetTabInstanceId ?? undefined
            }
      const selection = nodeReferences.resolveSendSelection(
        nodes,
        originWorkflow(turnOrigin),
        stagedTarget
      )
      if (selection === null) return 'withdrawn'
      commitCanvasPlacement()
      const { selectionWorkflow, sentNodes } = selection
      recordSendChatVersion(
        meta.clientMessageId,
        stagedTarget ?? selectionWorkflow ?? undefined
      )
      recordSendTelemetry(
        originThreadId,
        attachments.length,
        sentNodes.length,
        meta
      )
      releaseGate?.()
      const sentUsageScope = proactive.scope.value
      try {
        const sent = await prerequisites.sendWithFundsRecheck((onAccepted) =>
          session.sendMessage(
            text,
            attachments,
            sentNodes,
            references,
            () =>
              selectionWorkflow
                ? resolver.cloudIdFor(selectionWorkflow)
                : undefined,
            meta.clientMessageId,
            acceptedHandler(meta.clientMessageId, sentUsageScope, onAccepted),
            targetTabPath,
            targetTabInstanceId,
            dismissAsk
          )
        )
        return sent ? 'sent' : 'failed'
      } finally {
        if (proactive.scope.value === sentUsageScope) void proactive.refresh()
      }
    } finally {
      forgetDispatch(meta.clientMessageId)
    }
  }

  /** Re-dispatches a failed send under a new id with its recorded origin. */
  async function dispatchRetry(
    retryClientMessageId: string,
    retried: RetriedSend
  ): Promise<void> {
    recordRetryTelemetry(retryClientMessageId, retried)
    const selectionWorkflow = originWorkflow(pendingSendTurnOrigin(retried))
    const sentUsageScope = proactive.scope.value
    recordSendChatVersion(retryClientMessageId, selectionWorkflow)
    try {
      await prerequisites.sendWithFundsRecheck((onAccepted) =>
        session.sendMessage(
          retried.rawText,
          retried.sentAttachments,
          retried.sentTags,
          retried.workflowReferences,
          () =>
            selectionWorkflow
              ? resolver.cloudIdFor(selectionWorkflow)
              : undefined,
          retryClientMessageId,
          acceptedHandler(retryClientMessageId, sentUsageScope, onAccepted),
          retried.targetTabPath ?? null,
          retried.targetTabInstanceId ?? null
        )
      )
    } finally {
      forgetDispatch(retryClientMessageId)
      if (proactive.scope.value === sentUsageScope) void proactive.refresh()
      if (!conversationStore.getPendingSend(retryClientMessageId))
        composerStore.releaseRetainedAssets(
          pendingAssetOwnerKey(retryClientMessageId)
        )
    }
  }

  /** Cancels a held submission on the current chat, otherwise stops the turn. */
  function stop(method: AgentStopMethod): void {
    if (heldOnCurrentChat()) {
      const cancelled = composerStore.cancelGateHold()
      if (cancelled !== null)
        withdrawSubmission(
          cancelled.clientMessageId,
          cancelled.snapshot,
          cancelled.revision
        )
      return
    }
    void session.stopTurn(method)
  }

  function trackApprovalResolved(
    askId: string,
    decision: AgentRunApprovalDecision,
    decidedAt = Date.now(),
    shownAt = conversationStore.approvalShownAt(askId),
    turnId = conversationStore.approvalTurnId(askId)
  ): void {
    if (shownAt === undefined || turnId === undefined) return
    if (decision !== 'open_workflow')
      conversationStore.forgetApprovalTiming(askId)
    useTelemetry()?.trackAgentRunApprovalResolved({
      ask_id: askId,
      turn_id: turnId,
      decision,
      time_to_decide_ms: Math.max(0, decidedAt - shownAt)
    })
  }

  function trackRunApprovalAnswerFailure(
    askId: string,
    turnId: string | undefined,
    isRunApproval = true
  ): void {
    if (!isRunApproval) return
    useTelemetry()?.trackAgentRunApprovalAnswerFailed({
      ask_id: askId,
      turn_id: turnId ?? null
    })
  }

  /** Records the first time an approval card is shown. */
  function approvalShown(
    askId: string,
    turnId: string,
    workflowId: string | null
  ): void {
    if (!conversationStore.recordApprovalShown(askId, turnId, Date.now()))
      return
    useTelemetry()?.trackAgentRunApprovalShown({
      ask_id: askId,
      turn_id: turnId,
      workflow_id: workflowId
    })
  }

  /** Answers an ask and records a run-approval decision once it is accepted. */
  async function answer(
    askId: string,
    request: AgentAnswerRequest
  ): Promise<void> {
    const shownAt = conversationStore.approvalShownAt(askId)
    const turnId = conversationStore.approvalTurnId(askId)
    const isRunApproval = conversationStore.askKind(askId) === 'runApproval'
    const decidedAt = Date.now()
    const decision = runApprovalDecision(request)
    if (
      (await session.answerAsk(askId, request, () =>
        trackRunApprovalAnswerFailure(askId, turnId, isRunApproval)
      )) &&
      decision
    )
      trackApprovalResolved(askId, decision, decidedAt, shownAt, turnId)
  }

  /** Opens the workflow an approval targets and records that decision. */
  async function openApprovalWorkflow(
    askId: string,
    workflowId: string,
    workflowName?: string
  ): Promise<void> {
    const decidedAt = Date.now()
    if (await openWorkflow({ workflow_id: workflowId, name: workflowName }))
      trackApprovalResolved(askId, 'open_workflow', decidedAt)
  }

  useAutoModeRunApprovals({
    mode: () => runModeStore.mode,
    onUserSaved: runModeStore.onUserSaved,
    pendingRunApprovalAskIds: () =>
      conversationStore.pendingAskIds.filter(
        (askId) => conversationStore.askKind(askId) === 'runApproval'
      ),
    approve: (askId) => {
      const turnId = conversationStore.approvalTurnId(askId)
      conversationStore.forgetApprovalTiming(askId)
      void session.answerAsk(askId, { selected: ['run'] }, () =>
        trackRunApprovalAnswerFailure(askId, turnId)
      )
    }
  })

  return {
    sendTurn,
    dispatchRetry,
    stop,
    answer,
    approvalShown,
    openApprovalWorkflow,
    reportDispatched,
    acceptBackgroundTurn
  }
}
