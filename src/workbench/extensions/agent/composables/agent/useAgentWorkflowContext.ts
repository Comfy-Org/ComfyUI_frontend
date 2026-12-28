import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { LGraph } from '@comfyorg/litegraph/litegraph'
import { findNodeInHierarchy } from '@comfyorg/litegraph/utils/graphTraversalUtil'
import { reportError } from '@comfyorg/telemetry/reportError'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'

import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type {
  AgentCanvasStaleCause,
  AgentCrdtStatus,
} from '@/workbench/extensions/agent/crdt/agentCrdtStatus'
import { documentMayHaveMissedFrames } from '@/workbench/extensions/agent/crdt/unfollowedDocuments'
import type { DraftSnapshot } from '@/workbench/extensions/agent/services/agent/agentRestClient'
import type { TurnTab } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'

import type { TurnOrigin, WorkflowTurnContext } from './useAgentSession'

type WorkflowContextResolver = {
  ownCloudIdFor(workflow: ComfyWorkflow): string | undefined
  cloudIdAmbiguous(workflow: ComfyWorkflow): boolean
  boundOrOpenWorkflowFor(workflowId: string): ComfyWorkflow | null
}

type WorkflowContextCrdtStatus = Pick<
  AgentCrdtStatus,
  'canvasMayBeStale' | 'canvasStaleCause' | 'terminal'
>

interface AgentWorkflowContextOptions {
  resolver: WorkflowContextResolver
  boundWorkflowId: () => string | null
  crdtStatus: () => WorkflowContextCrdtStatus
  /**
   * The document sequence the live canvas of `documentId` reflects, or null
   * when the follower cannot vouch for one (not bound to it, baseline not yet
   * integrated, or the canvas may be stale).
   */
  appliedDocSequence: (documentId: string) => number | null
}

/** Workflows whose live graph `graphId`, or a subgraph under it, holds `nodeId`. */
export function workflowsHoldingNode(
  workflows: readonly ComfyWorkflow[],
  graphId: string,
  nodeId: NodeId,
): ComfyWorkflow[] {
  return workflows.filter(({ graph }) => {
    const owning = graph?.id === graphId ? graph : graph?.subgraphs.get(graphId)
    return owning ? findNodeInHierarchy(owning, nodeId) !== null : false
  })
}

/**
 * Resolves the workflow an Agent turn targets and the context sent with it.
 */
export function useAgentWorkflowContext({
  resolver,
  boundWorkflowId,
  crdtStatus,
  appliedDocSequence,
}: AgentWorkflowContextOptions) {
  const agentPanelStore = useAgentPanelStore()
  const workflowStore = useWorkflowStore()
  const bindingStore = useAgentWorkflowTabBindingStore()
  const { selectedWorkflow: selectedTarget } = storeToRefs(agentPanelStore)
  const { ownCloudIdFor, cloudIdAmbiguous, boundOrOpenWorkflowFor } = resolver

  const detached = computed(() => selectedTarget.value === null)

  function originWorkflow(origin?: TurnOrigin): ComfyWorkflow | undefined {
    if (origin === null) return undefined
    if (origin === undefined) return selectedTarget.value ?? undefined
    if (origin.tabInstanceId !== undefined)
      return workflowStore.openWorkflows.find(
        (workflow) => workflow.instanceId === origin.tabInstanceId,
      )
    return workflowStore.openWorkflows.find(
      (workflow) => workflow.path === origin.tabPath,
    )
  }

  function turnContext(origin?: TurnOrigin): WorkflowTurnContext | undefined {
    if (origin === undefined && detached.value) return undefined
    const target = originWorkflow(origin)
    if (!target) return undefined
    const id = ownCloudIdFor(target)
    const pinned = {
      tabPath: target.path,
      tabInstanceId: target.instanceId,
      boundIdAtSend: bindingStore.workflowIdFor(target.path),
    }
    return id === undefined
      ? { ...pinned, canMint: target.isTemporary }
      : { id, ...pinned }
  }

  function serializedCanvas(target: ComfyWorkflow) {
    return captureCanvas(target).content
  }

  /** `captured` is true only when `content` was refreshed from the live canvas. */
  function captureCanvas(target: ComfyWorkflow) {
    const captured =
      target.path === workflowStore.activeWorkflow?.path
        ? (target.changeTracker?.prepareForSave() ?? false)
        : false
    return { content: target.activeState, captured }
  }

  function ambiguousTarget(origin?: TurnOrigin): boolean {
    if (origin === undefined && detached.value) return false
    const target = originWorkflow(origin)
    return target !== undefined && cloudIdAmbiguous(target)
  }

  function reportWithheldDraft(workflowId: string | undefined): void {
    const errorType = 'agent_canvas_draft_withheld_stale'
    const status = crdtStatus()
    reportError(new Error('agent canvas draft withheld: canvas may be stale'), {
      surface: 'agent',
      errorType,
      level: 'warning',
      fingerprint: [errorType],
      tags: {
        failure_kind: 'bad_state',
        feature_area: 'agent',
        operation: 'send',
        stale_cause: canvasStaleCauseFor(workflowId) ?? 'unknown',
        stale_terminal: status.terminal ?? 'none',
        outcome: 'withheld',
      },
      context: { workflowId },
    })
  }

  function boundCanvasMayBeStale(documentId: string): boolean {
    return boundWorkflowId() === documentId && crdtStatus().canvasMayBeStale
  }

  /**
   * Whether the tab showing `documentId` may hold an older graph than the
   * document: the bound follower says so, or this page stopped following that
   * document and has not caught it up since (a chat switch rebinds the
   * follower, but the tab keeps the old canvas).
   */
  function canvasMissedDocumentFrames(documentId: string | undefined): boolean {
    return (
      documentId !== undefined &&
      (boundCanvasMayBeStale(documentId) ||
        documentMayHaveMissedFrames(documentId))
    )
  }

  function canvasStaleCauseFor(
    documentId: string | undefined,
  ): AgentCanvasStaleCause {
    if (documentId === undefined) return null
    if (boundCanvasMayBeStale(documentId)) return crdtStatus().canvasStaleCause
    return documentMayHaveMissedFrames(documentId) ? 'tab_inactive' : null
  }

  function draft(origin?: TurnOrigin): DraftSnapshot | undefined {
    if (origin === undefined && detached.value) return undefined
    const target = originWorkflow(origin)
    if (!target) return undefined
    const documentId = ownCloudIdFor(target)
    if (canvasMissedDocumentFrames(documentId)) {
      if (target.activeState) reportWithheldDraft(documentId)
      return undefined
    }
    const { content, captured } = captureCanvas(target)
    if (!content) return undefined
    // The sequence vouches for the live canvas the follower projects onto, so
    // it rides along only when this draft is that canvas, refreshed just now.
    // A skipped capture (open change transaction, restore) or another tab with
    // the same cloud id would pair stale content with a newer sequence.
    const docSeq =
      documentId !== undefined &&
      captured &&
      boundOrOpenWorkflowFor(documentId) === target
        ? appliedDocSequence(documentId)
        : null
    return docSeq === null ? { content } : { content, doc_seq: docSeq }
  }

  function canvasFor(workflowId: string): Record<string, unknown> | null {
    const target = boundOrOpenWorkflowFor(workflowId)
    return target ? serializedCanvas(target) : null
  }

  function boundRootGraphId(): RootGraphId | null {
    const bound = boundWorkflowId()
    if (bound === null) return null
    const id = boundOrOpenWorkflowFor(bound)?.activeState?.id
    return id === undefined ? null : toRootGraphId(id)
  }

  function openWorkflowsHoldingNode(
    graphId: string,
    nodeId: NodeId,
  ): ComfyWorkflow[] {
    return workflowsHoldingNode(workflowStore.openWorkflows, graphId, nodeId)
  }

  function visibleWorkflowIdFor(rootGraph: LGraph): string | null {
    const id = bindingStore.workflowIdForGraph(rootGraph)
    return id === undefined || bindingStore.followsSaveAs(id) ? null : id
  }

  function tabAt(
    path: string | undefined,
    status: 'guessed' | 'known',
  ): TurnTab {
    const workflow =
      path === undefined ? undefined : workflowStore.getWorkflowByPath(path)
    return workflow
      ? { status, workflowInstanceId: workflow.instanceId }
      : { status: 'unknown' }
  }

  function turnTab(): TurnTab {
    if (detached.value)
      return {
        status: agentPanelStore.canRestoreWorkflow ? 'unknown' : 'none',
      }
    const bound = boundWorkflowId()
    const context = turnContext()
    if (bound === null)
      return tabAt(
        context?.id === undefined ? undefined : context.tabPath,
        'guessed',
      )
    return tabAt(
      bindingStore.tabPathFor(bound) ??
        (context?.id === bound ? context.tabPath : undefined),
      'known',
    )
  }

  function turnTabFor(origin?: TurnOrigin, workflowId?: string): TurnTab {
    if (origin === undefined) return turnTab()
    if (origin === null && workflowId === undefined) return { status: 'none' }
    const context = turnContext(origin)
    if (workflowId !== undefined)
      return tabAt(
        bindingStore.tabPathFor(workflowId) ??
          (context?.id === workflowId ? context.tabPath : undefined),
        'known',
      )
    return tabAt(context?.tabPath, 'guessed')
  }

  return {
    detached,
    originWorkflow,
    turnContext,
    ambiguousTarget,
    draft,
    canvasFor,
    canvasMissedDocumentFrames,
    canvasStaleCauseFor,
    boundRootGraphId,
    visibleWorkflowIdFor,
    openWorkflowsHoldingNode,
    turnTab,
    turnTabFor,
  }
}
