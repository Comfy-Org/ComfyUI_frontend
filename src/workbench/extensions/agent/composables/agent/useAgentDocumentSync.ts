import type { Ref } from 'vue'
import { watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import {
  readWorkflowDraftLineage,
  writeWorkflowDraftLineage
} from '@/platform/workflow/core/services/workflowService'
import { useApp } from '@/scripts/appInstance'
import { useWorkflowTabActivityStore } from '@/stores/workflowTabActivityStore'
import { retainDocOpMinterForPage } from '@/workbench/extensions/agent/agentPageOpMinter'
import type { AgentDocFrameTransport } from '@/workbench/extensions/agent/crdt/agentDocFrameTransport'
import type { LiveGraphApplierDeps } from '@/workbench/extensions/agent/crdt/liveGraphApplier'
import {
  retainAgentFollowerSessionsForPage,
  useAgentCrdtFollower
} from '@/workbench/extensions/agent/crdt/useAgentCrdtFollower'
import {
  formatWorkflowSyncErrorDetail,
  workflowSyncErrorTelemetryCode
} from '@/workbench/extensions/agent/crdt/workflowSyncErrorDetail'
import type { CanvasConfirmation } from '@/workbench/extensions/agent/services/agent/agentEventTransport'
import { areAgentWorkflowIdsEquivalent } from '@/workbench/extensions/agent/services/agent/agentWorkflowId'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentGraphActivityStore } from '@/workbench/extensions/agent/stores/agent/agentGraphActivityStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'

import { trackAgentError } from './useAgentSession'
import type { useAgentWorkflowContext } from './useAgentWorkflowContext'
import type { useAgentWorkflowResolver } from './useAgentWorkflowResolver'

type WorkflowContext = ReturnType<typeof useAgentWorkflowContext>

/** Renderer-owned port the composition root injects; this module stays renderer-free. */
interface AgentDocumentSyncRendererPort {
  /** Whether the canvas exists. Reactive reads are tracked. */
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
 * Connects the Agent panel to the page-owned document sync: installs the panel
 * as the live consumer of the workflow document's follower session, retains
 * that session and the op producer for the page, delivers held restores, and
 * gates canvas confirmation on the follower status.
 *
 * Construction, reset and release stay with the session owner in
 * `crdt/useAgentCrdtFollower.ts` and `agentPageOpMinter.ts`. See
 * `docs/adr/CRDT-FOLLOWER-0052-the-workflow-document-owns-the-follower-session.md`.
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
  openWorkflowsHoldingNode
}: AgentDocumentSyncOptions) {
  const { t } = useI18n()
  const toast = useToast()
  const agentPanelStore = useAgentPanelStore()
  const bindingStore = useAgentWorkflowTabBindingStore()
  const conversationStore = useAgentConversationStore()
  const graphActivity = useAgentGraphActivityStore()
  const tabActivity = useWorkflowTabActivityStore()

  // The CRDT follower is the inbound content channel: subscribes to the
  // session's bound workflow while its tab is active. Suspending the background
  // subscription makes reopening pull state-vector catch-up only after the
  // workflow's serialized activeState has hydrated the transient stores.
  const {
    status: crdtStatus,
    debugSnapshot: crdtDebugSnapshot,
    retrySubscription,
    canResumeHeldWorkflow
  } = useAgentCrdtFollower(boundWorkflowId, {
    transport,
    userId: () => userId.value,
    identityReady: () => userId.value !== null,
    isTargetActive: isBoundWorkflowActive,
    // `app.isGraphReady` is a plain getter; reading the canvas (set right
    // after `app.setup()`) makes the follower's graph watch fire once the root
    // graph exists.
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
            conversationStore.activeTurnId
          )
          if (isTurnIdle()) graphActivity.finishTurn()
        }
      },
      onReset: graphActivity.resetWorkflow,
      onLineageConfirmed({ workflowId, lineageSeq }) {
        const path = bindingStore.tabPathFor(workflowId)
        if (path) writeWorkflowDraftLineage(path, { workflowId, lineageSeq })
      },
      onSyncError: (message, code) => {
        toast.error(t('agent.workflowSyncFailedTitle'), {
          description: formatWorkflowSyncErrorDetail(t, message, code)
        })
        trackAgentError('workflow_sync_failed', 'post_acceptance', 'toast', {
          retryable: false,
          syncErrorCode: workflowSyncErrorTelemetryCode(code)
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
            syncRefusalCode: refusalCode
          }
        )
      }
    },
    applierDeps: {
      getCanvas: () => useApp().canvas,
      withRemoteActor: renderer.withRemoteActor,
      viewportBounds: renderer.viewportBounds
    },
    canvasFor,
    knownLineageFor(workflowId) {
      const path = bindingStore.tabPathFor(workflowId)
      const lineage = path ? readWorkflowDraftLineage(path) : null
      return lineage?.workflowId === workflowId ? lineage.lineageSeq : null
    }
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
    boundGraph: () => {
      const bound = boundWorkflowId.value
      return bound === null
        ? null
        : (boundOrOpenWorkflowFor(bound)?.graph ?? null)
    },
    tabPathForWorkflow: (workflowId) => bindingStore.tabPathFor(workflowId),
    showWaitingEdits: (tabPaths) => tabActivity.setWaitingEditPaths(tabPaths)
  })
  watch([() => crdtStatus.value.connected, boundWorkflowId], () =>
    docOpMinter.deliverHeldRestores()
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
    () => crdtStatus.value.outcomes.appliedLive
  )

  return {
    crdtStatus,
    crdtDebugSnapshot,
    retrySubscription,
    canResumeHeldWorkflow
  }
}
