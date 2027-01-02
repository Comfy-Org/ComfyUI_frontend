import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { reportError } from '@comfyorg/telemetry/reportError'
import { isEqual } from 'es-toolkit'
import type { EffectScope } from 'vue'
import { effectScope, watch } from 'vue'

import type { LGraph } from '@/lib/litegraph/src/LGraph'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'

import type { AgentDocFrameTransport } from './crdt/agentDocFrameTransport'
import type {
  DeferredLinkInput,
  DocOpMinter,
  InteriorNodeAddress,
} from './crdt/docOpMinter'
import { attachDocOpMinter } from './crdt/docOpMinter'
import { reportLostEdit } from './crdt/reportLostEdit'
import { retainedAgentFollowerSessionRef } from './crdt/useAgentCrdtFollower'

export interface AgentPanelOpMinterInputs {
  isEnabled(): boolean
  /** Whether the bound workflow's tab is active and an identity is resolved. */
  isTargetActive(): boolean
  getGraph(): LGraph | null
  /** Whether `workflow` is the one whose document the session is bound to. */
  isBoundWorkflow(workflow: ComfyWorkflow): boolean
  /** The bound workflow's own serialized root graph id. */
  boundRootGraphId(): RootGraphId | null
  /** The bound workflow's id, or null when none is bound. */
  boundWorkflowId?(): string | null
  /** The bound workflow tab's own live root graph, on the canvas or not. */
  boundGraph?(): LGraph | null
  visibleWorkflowIdFor(rootGraph: LGraph): string | null
  /** Open tabs whose live graph `graphId` (root or subgraph) holds `nodeId`. */
  openWorkflowsHoldingNode?(
    graphId: string,
    nodeId: NodeId,
  ): readonly ComfyWorkflow[]
  /** The open tab bound to `workflowId`, if any. Reactive reads are tracked. */
  tabPathForWorkflow?(workflowId: string): string | undefined
  showWaitingEdits?(tabPaths: readonly string[]): void
}

type PageOpMinterHandle = Pick<
  DocOpMinter,
  'deliverHeldRestores' | 'defersLinkIntent'
>

const NO_WAITING_EDITS: ReadonlySet<string> = new Set()

interface PageOpMinter {
  readonly transport: AgentDocFrameTransport
  readonly scope: EffectScope
  minter: DocOpMinter | null
  inputs: AgentPanelOpMinterInputs
}

const minters = new WeakMap<AgentDocFrameTransport, PageOpMinter>()
const liveMinters = new Set<PageOpMinter>()

/**
 * Resolve the page's op producer for `transport`, creating it on first use, and
 * install `inputs` as the live panel's answers.
 *
 * The handle carries no `detach`: the producer's lifetime is the page, and a
 * panel close must not be able to stop it. Page teardown goes through
 * {@link destroyAgentPageOpMinters}. See
 * `docs/adr/CRDT-FOLLOWER-the-workflow-document-owns-the-follower-session.md`
 * Stage 2.
 */
export function retainDocOpMinterForPage(
  transport: AgentDocFrameTransport,
  inputs: AgentPanelOpMinterInputs,
): PageOpMinterHandle {
  const existing = minters.get(transport)
  if (existing !== undefined) {
    existing.inputs = inputs
    return {
      deliverHeldRestores: () => existing.minter?.deliverHeldRestores(),
      defersLinkIntent: (graphId, nodeId, inputName, inputSlot) =>
        existing.minter?.defersLinkIntent(
          graphId,
          nodeId,
          inputName,
          inputSlot,
        ) ?? false,
    }
  }
  const owner: PageOpMinter = {
    transport,
    inputs,
    minter: null,
    scope: effectScope(true),
  }
  const pageHeldSession = retainedAgentFollowerSessionRef(transport)
  const session = () => pageHeldSession.value
  const attached = attachDocOpMinter({
    isEnabled: () => owner.inputs.isEnabled(),
    isDocBound: () =>
      owner.inputs.isTargetActive() && (session()?.subscriptionSent() ?? false),
    onUnboundLocalIntent: (reason) =>
      session()?.noteUnboundLocalIntent(undefined, reason),
    onUnboundVisibleIntent: (rootGraph: LGraph, reason) => {
      const workflowId = owner.inputs.visibleWorkflowIdFor(rootGraph)
      if (workflowId !== null)
        session()?.noteUnboundLocalIntent(workflowId, reason)
    },
    isBoundWorkflow: (workflow: ComfyWorkflow) =>
      owner.inputs.isBoundWorkflow(workflow),
    enqueue: (operations) => {
      const current = session()
      if (current === null) {
        reportLostEdit('undeliverable', operations, {
          code: 'no_page_session',
        })
        return
      }
      current.enqueueHumanOperations(operations)
    },
    getGraph: () => owner.inputs.getGraph(),
    boundRootGraphId: () => owner.inputs.boundRootGraphId(),
    boundGraph: () => owner.inputs.boundGraph?.() ?? null,
    isHeldByUnboundTab: (graphId: string, nodeId: NodeId) =>
      (owner.inputs.openWorkflowsHoldingNode?.(graphId, nodeId) ?? []).some(
        (workflow) => !owner.inputs.isBoundWorkflow(workflow),
      ),
    isBackgroundWorkflowWrite: (graphId: string, nodeId: NodeId) => {
      const visible = owner.inputs.getGraph()?.rootGraph
      if (visible?.id === graphId || visible?.subgraphs.has(graphId))
        return false
      const holders =
        owner.inputs.openWorkflowsHoldingNode?.(graphId, nodeId) ?? []
      return (
        holders.length > 0 &&
        !holders.some((workflow) => owner.inputs.isBoundWorkflow(workflow))
      )
    },
    docGrowSlot: (nodeId, linkId) => session()?.docGrowSlot(nodeId, linkId),
    docInputNames: (nodeId: NodeId) => session()?.docInputNames(nodeId) ?? null,
    docWidgetValue: (nodeId: NodeId, widgetName: string) =>
      session()?.docWidgetValue(nodeId, widgetName),
    docPromotedWidgets: (nodeId: NodeId) =>
      session()?.docPromotedWidgets(nodeId) ?? null,
    mayWritePromotedHost: (nodeId: NodeId) =>
      session()?.mayWritePromotedHost(nodeId) ?? false,
    isPreMintBinding: () => session()?.isPreMintBinding() ?? false,
    docHasSubgraphDefinition: (definitionId: string) =>
      session()?.docHasSubgraphDefinition(definitionId) ?? false,
    docRoutesInteriorThroughHost: (
      hostId: NodeId,
      definitionId: string,
      interiorNodeId: NodeId | string,
      interiorLinkIds?: readonly (NodeId | string)[],
    ) =>
      session()?.docRoutesInteriorThroughHost(
        hostId,
        definitionId,
        interiorNodeId,
        interiorLinkIds,
      ) ?? false,
    docAddsInteriorThroughHost: (address: InteriorNodeAddress) =>
      session()?.docAddsInteriorThroughHost(address) ?? false,
    docInteriorDeleteId: (
      hostId: NodeId,
      definitionId: string,
      removed: { id: NodeId | string; node?: LGraphNode },
      interiorLinkIds: readonly (NodeId | string)[],
    ) =>
      session()?.docInteriorDeleteId(
        hostId,
        definitionId,
        removed,
        interiorLinkIds,
      ),
    unechoedInteriorAdd: (address: InteriorNodeAddress, take?: boolean) =>
      session()?.unechoedInteriorAdd(address, take) ?? false,
    boundDoc: () => session()?.boundDoc() ?? null,
    docInteriorInputNames: (address: InteriorNodeAddress) =>
      session()?.docInteriorInputNames(address) ?? null,
    docFeedsInteriorInputFromIo: (
      address: InteriorNodeAddress,
      targetSlot: number,
    ) => session()?.docFeedsInteriorInputFromIo(address, targetSlot) ?? true,
    onWidgetWriteRefused: (nodeId: NodeId, widgetName: string) =>
      session()?.notifyWidgetWriteRefused(nodeId, widgetName),
    onDeferredLinkIntentEnded: (input) => session()?.replayHeldLinks(input),
    boundWorkflowId: () => owner.inputs.boundWorkflowId?.() ?? null,
    onWorkflowEditsDropped: (workflowId: string, input: DeferredLinkInput) =>
      session()?.noteDroppedEdits(workflowId, input),
  })
  owner.minter = attached
  minters.set(transport, owner)
  liveMinters.add(owner)
  owner.scope.run(() => {
    watch(
      [
        pageHeldSession,
        () => pageHeldSession.value?.status.value.connected ?? false,
      ],
      () => attached.deliverHeldRestores(),
    )
    watch(
      () => {
        const workflowIds =
          pageHeldSession.value?.waitingEditWorkflowIds.value ??
          NO_WAITING_EDITS
        return [...workflowIds]
          .flatMap((workflowId) => {
            const path = owner.inputs.tabPathForWorkflow?.(workflowId)
            return path === undefined ? [] : [path]
          })
          .sort()
      },
      (tabPaths, previous: string[] | undefined) => {
        if (isEqual(previous, tabPaths)) return
        owner.inputs.showWaitingEdits?.(tabPaths)
      },
      { immediate: true },
    )
  })
  return {
    deliverHeldRestores: () => attached.deliverHeldRestores(),
    defersLinkIntent: (graphId, nodeId, inputName, inputSlot) =>
      attached.defersLinkIntent(graphId, nodeId, inputName, inputSlot),
  }
}

function releaseWithoutPropagating(
  step: 'scope' | 'detach',
  dispose: () => void,
): void {
  try {
    dispose()
  } catch (error) {
    try {
      reportError(error, {
        surface: 'agent',
        errorType: 'failure_detaching_agent_page_op_minter',
        tags: { step },
      })
    } catch {
      void 0
    }
  }
}

/**
 * Detach every page-owned op producer. Page teardown and tests only — never
 * reachable from a panel close.
 */
export function destroyAgentPageOpMinters(): void {
  for (const owner of liveMinters) {
    releaseWithoutPropagating('scope', () => owner.scope.stop())
    releaseWithoutPropagating('detach', () => owner.minter?.detach())
    owner.minter = null
    minters.delete(owner.transport)
  }
  liveMinters.clear()
}
