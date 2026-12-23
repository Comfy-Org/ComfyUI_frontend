import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { Ref } from 'vue'
import { onScopeDispose, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import {
  readWorkflowDraftLineage,
  writeWorkflowDraftLineage,
} from '@/platform/workflow/core/services/workflowService'
import { useApp } from '@/scripts/appInstance'
import { useAgentHighlightStore } from '@/stores/agentHighlightStore'
import { useWorkflowTabActivityStore } from '@/stores/workflowTabActivityStore'
import { retainDocOpMinterForPage } from '@/workbench/extensions/agent/agentPageOpMinter'
import type { AgentDocFrameTransport } from '@/workbench/extensions/agent/crdt/agentDocFrameTransport'
import type { LiveGraphApplierDeps } from '@/workbench/extensions/agent/crdt/liveGraphApplier'
import {
  retainAgentFollowerSessionsForPage,
  useAgentCrdtFollower,
} from '@/workbench/extensions/agent/crdt/useAgentCrdtFollower'
import {
  formatWorkflowSyncErrorDetail,
  workflowSyncErrorTelemetryCode,
} from '@/workbench/extensions/agent/crdt/workflowSyncErrorDetail'
import type { CanvasConfirmation } from '@/workbench/extensions/agent/services/agent/agentEventTransport'
import { areAgentWorkflowIdsEquivalent } from '@/workbench/extensions/agent/services/agent/agentWorkflowId'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentGraphActivityStore } from '@/workbench/extensions/agent/stores/agent/agentGraphActivityStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'

import { trackAgentError } from './useAgentSession'
import type { useAgentWorkflowContext } from './useAgentWorkflowContext'
import type { useAgentWorkflowResolver } from './useAgentWorkflowResolver'

type WorkflowContext = ReturnType<typeof useAgentWorkflowContext>

/** Renderer capabilities the composition root injects. */
interface AgentDocumentSyncRendererPort {
  hasCanvas(): boolean
  withRemoteActor: NonNullable<LiveGraphApplierDeps['withRemoteActor']>
  viewportBounds: NonNullable<LiveGraphApplierDeps['viewportBounds']>
}

interface AgentDocumentSyncOptions {
  transport: AgentDocFrameTransport
  renderer: AgentDocumentSyncRendererPort
  boundWorkflowId: Ref<string | null>
  isBoundWorkflowActive: Readonly<Ref<boolean>>
  userId: Readonly<Ref<string | null>>
  isTurnIdle: () => boolean
  boundOrOpenWorkflowFor: ReturnType<
    typeof useAgentWorkflowResolver
  >['boundOrOpenWorkflowFor']
  canvasFor: WorkflowContext['canvasFor']
  boundRootGraphId: WorkflowContext['boundRootGraphId']
  visibleWorkflowIdFor: WorkflowContext['visibleWorkflowIdFor']
  openWorkflowsHoldingNode: WorkflowContext['openWorkflowsHoldingNode']
}

/**
 * Installs the Agent panel as the live consumer of the workflow document's
 * follower session and gates canvas confirmation on its status. See
 * `docs/adr/CRDT-FOLLOWER-the-workflow-document-owns-the-follower-session.md`.
 */
export function useAgentDocumentSync({
  transport,
  renderer,
  boundWorkflowId,
  isBoundWorkflowActive,
  userId,
  isTurnIdle,
  boundOrOpenWorkflowFor,
  canvasFor,
  boundRootGraphId,
  visibleWorkflowIdFor,
  openWorkflowsHoldingNode,
}: AgentDocumentSyncOptions) {
  const { t } = useI18n()
  const toast = useToast()
  const agentPanelStore = useAgentPanelStore()
  const bindingStore = useAgentWorkflowTabBindingStore()
  const conversationStore = useAgentConversationStore()
  const graphActivity = useAgentGraphActivityStore()
  const tabActivity = useWorkflowTabActivityStore()
  const agentHighlight = useAgentHighlightStore()
  const { flags } = useFeatureFlags()

  function isOpenThreadActor(actor: string | undefined): boolean {
    const { threadId } = conversationStore
    return threadId !== null && actor?.startsWith(`agent:${threadId}:`) === true
  }

  agentHighlight.isFollowing = true
  if (isTurnIdle()) agentHighlight.finishTurn()
  onScopeDispose(() => {
    agentHighlight.isFollowing = false
  })

  const {
    status: crdtStatus,
    debugSnapshot: crdtDebugSnapshot,
    retrySubscription,
    canResumeHeldWorkflow,
  } = useAgentCrdtFollower(boundWorkflowId, {
    transport,
    userId: () => userId.value,
    identityReady: () => userId.value !== null,
    isTargetActive: isBoundWorkflowActive,
    getGraph: () =>
      renderer.hasCanvas() && useApp().isGraphReady
        ? (useApp().rootGraphOrUndefined ?? null)
        : null,
    events: {
      onAppliedUpdate({ workflowId, opIds, isLive }) {
        conversationStore.notifyCanvasCaughtUp({ workflowId, opIds, isLive })
      },
      onMaterialized({ workflowId, nodeIds }) {
        const rootGraph = useApp().rootGraphOrUndefined
        if (rootGraph) {
          graphActivity.recordMaterialized(
            { workflowId, rootGraphId: toRootGraphId(rootGraph.id) },
            nodeIds,
            conversationStore.activeTurnId,
          )
          if (isTurnIdle()) graphActivity.finishTurn()
        }
      },
      onAgentEdit({ actor, nodes }) {
        const rootGraph = useApp().rootGraphOrUndefined
        if (
          !rootGraph ||
          !flags.agentHighlightEnabled ||
          !isOpenThreadActor(actor)
        )
          return
        agentHighlight.recordEdits({
          agent: {
            name: t('agent.title'),
            icon: 'icon-[lucide--astroid]',
            color: {
              cursor: 'var(--color-white)',
              label: 'var(--color-charcoal-800)',
            },
          },
          rootGraphId: toRootGraphId(rootGraph.id),
          nodes,
        })
        if (isTurnIdle()) agentHighlight.finishTurn()
      },
      onReset(workflowId) {
        graphActivity.resetWorkflow(workflowId)
        const rootGraph = useApp().rootGraphOrUndefined
        if (rootGraph) agentHighlight.resetWorkflow(toRootGraphId(rootGraph.id))
      },
      onLineageConfirmed({ workflowId, lineageSeq }) {
        const path = bindingStore.tabPathFor(workflowId)
        if (path) writeWorkflowDraftLineage(path, { workflowId, lineageSeq })
      },
      onSyncError: (message, code, catalog) => {
        toast.error(t('agent.workflowSyncFailedTitle'), {
          description: formatWorkflowSyncErrorDetail(t, message, code),
        })
        trackAgentError('workflow_sync_failed', 'post_acceptance', 'toast', {
          retryable: false,
          syncErrorCode: workflowSyncErrorTelemetryCode(code),
          refusedClasses: catalog?.refusedClasses,
          refusedTotal: catalog?.refusedTotal,
        })
      },
      onSyncGaveUp({ reason, refusalCode }) {
        const showsRetryNotice =
          agentPanelStore.isOpen && agentPanelStore.view.screen === 'chat'
        trackAgentError(
          'workflow_sync_failed',
          'post_acceptance',
          showsRetryNotice ? 'inline_notice' : 'none',
          {
            retryable: true,
            syncErrorCode: reason,
            syncRefusalCode: refusalCode,
          },
        )
      },
    },
    applierDeps: {
      getCanvas: () => useApp().canvas,
      withRemoteActor: renderer.withRemoteActor,
      viewportBounds: renderer.viewportBounds,
      holdsLocalLink: ({ graphId, nodeId, inputName }) =>
        docOpMinter.defersLinkIntent(graphId, nodeId, inputName),
    },
    canvasFor,
    knownLineageFor(workflowId) {
      const path = bindingStore.tabPathFor(workflowId)
      const lineage = path ? readWorkflowDraftLineage(path) : null
      return lineage?.workflowId === workflowId ? lineage.lineageSeq : null
    },
  })
  retainAgentFollowerSessionsForPage(transport)
  const docOpMinter = retainDocOpMinterForPage(transport, {
    isEnabled: () => agentPanelStore.enabled,
    isTargetActive: () => isBoundWorkflowActive.value && userId.value !== null,
    visibleWorkflowIdFor,
    openWorkflowsHoldingNode,
    isBoundWorkflow: (workflow) => {
      const bound = boundWorkflowId.value
      return (
        bound !== null && boundOrOpenWorkflowFor(bound)?.path === workflow.path
      )
    },
    getGraph: () =>
      useApp().isGraphReady ? (useApp().rootGraphOrUndefined ?? null) : null,
    boundRootGraphId,
    boundWorkflowId: () => boundWorkflowId.value,
    boundGraph: () => {
      const bound = boundWorkflowId.value
      return bound === null
        ? null
        : (boundOrOpenWorkflowFor(bound)?.graph ?? null)
    },
    tabPathForWorkflow: (workflowId) => bindingStore.tabPathFor(workflowId),
    showWaitingEdits: (tabPaths) => tabActivity.setWaitingEditPaths(tabPaths),
  })
  watch([() => crdtStatus.value.connected, boundWorkflowId], () =>
    docOpMinter.deliverHeldRestores(),
  )

  function canvasConfirmationState(workflowId?: string): CanvasConfirmation {
    const bound = boundWorkflowId.value ?? undefined
    if (bound === undefined) return 'none'
    if (
      workflowId !== undefined &&
      !areAgentWorkflowIdsEquivalent(bound, workflowId)
    )
      return 'unavailable'
    if (!isBoundWorkflowActive.value) return 'unavailable'
    const status = crdtStatus.value
    if (!status.enabled) return 'none'
    if (status.connected) return 'awaiting'
    return status.terminal === null ? 'none' : 'unavailable'
  }
  conversationStore.setCanvasSyncGate(
    canvasConfirmationState,
    () => crdtStatus.value.outcomes.appliedLive,
  )
  let gateInstalled = true
  function releaseCanvasSyncGate(): void {
    if (!gateInstalled) return
    gateInstalled = false
    conversationStore.setCanvasSyncGate(() => 'none')
  }
  onScopeDispose(releaseCanvasSyncGate)

  return {
    crdtStatus,
    crdtDebugSnapshot,
    retrySubscription,
    canResumeHeldWorkflow,
    releaseCanvasSyncGate,
  }
}
