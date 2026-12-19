import { nodesMap } from '@comfyorg/comfy-multi-player'
import type { Op } from '@comfyorg/comfy-multi-player'
import type * as Y from 'yjs'

import type { LGraph } from '@/lib/litegraph/src/litegraph'
import type { NodeId } from '@comfyorg/graph-model/nodeId'

import { recordDevEvent } from './crdtLog'
import { DocChangeCollector } from './docChangeCollector'
import type { DocUpdate } from './docFrameClient'
import type { FollowerDoc } from './followerDoc'
import type { GraphOperation } from './graphOperations'
import type { ClassifiedDocUpdate } from './layoutFollowerBridge'
import { isLiveAgentUpdate } from './layoutFollowerBridge'
import { LiveGraphApplier, readDocWidgetValue } from './liveGraphApplier'
import type {
  ApplyMode,
  FrameChanges,
  LiveGraphApplierDeps,
  NodeChange,
  RemoteApplyContext
} from './liveGraphApplier'
import { LocalWidgetWrites } from './localWidgetWrites'
import { changesForRejectedOps } from './rejectedOpChanges'

interface BoundTarget {
  follower: FollowerDoc
  collector: DocChangeCollector
  reportedPendingNodes: Map<string, NodeChange>
  failedProjections: FailedProjection[]
  deferred: 'none' | 'catch-up' | 'mixed'
}

interface FailedProjection {
  changes: FrameChanges
  context: RemoteApplyContext
  mode: ApplyMode
}

export interface DocNodeDelta {
  added: readonly string[]
  removed: readonly string[]
}

export type FrameOutcome =
  | { applied: false; nodes: DocNodeDelta }
  | {
      applied: true
      hadChanges: boolean
      nodes: DocNodeDelta
      createdNodeIds: NodeId[]
      failureCount: number
    }

const EMPTY_DELTA: DocNodeDelta = { added: [], removed: [] }

function docNodeDelta(changes: FrameChanges): DocNodeDelta {
  const added: string[] = []
  const removed: string[] = []
  for (const [id, change] of changes.nodes) {
    if (change === 'add') added.push(id)
    else if (change === 'delete') removed.push(id)
  }
  return { added, removed }
}

function changesAgainstDoc(doc: Y.Doc, changes: FrameChanges): FrameChanges {
  const docNodes = nodesMap(doc)
  const nodes = new Map<string, NodeChange>()
  for (const [id, change] of changes.nodes) {
    if (!docNodes.has(id)) nodes.set(id, 'delete')
    else nodes.set(id, change === 'delete' ? 'update' : change)
  }
  return { ...changes, nodes }
}

function hasFrameChanges(changes: FrameChanges): boolean {
  const collections = [
    changes.nodes,
    changes.widgets,
    changes.resyncNodes,
    changes.links,
    changes.interiors,
    changes.interiorDefinitions,
    changes.interiorDeletes,
    changes.groups
  ]
  return collections.some((collection) => collection && collection.size > 0)
}

function pendingNodeDelta(target: BoundTarget, changes: FrameChanges) {
  const frameNodes = new Map(
    [...changes.nodes].filter(
      ([id, change]) => target.reportedPendingNodes.get(id) !== change
    )
  )
  target.reportedPendingNodes = new Map(changes.nodes)
  return docNodeDelta({ ...changes, nodes: frameNodes })
}

export class AgentCrdtProjection {
  private readonly targets = new Map<string, BoundTarget>()
  private readonly replacedLineages = new Set<string>()
  private readonly localWrites = new Map<string, LocalWidgetWrites>()
  private projectingWorkflowId: string | null = null
  private readonly applier: LiveGraphApplier

  constructor(
    private readonly getGraph: () => LGraph | null,
    deps: Omit<LiveGraphApplierDeps, 'getGraph' | 'holdsLocalWrite'> = {}
  ) {
    this.applier = new LiveGraphApplier({
      ...deps,
      getGraph,
      holdsLocalWrite: (nodeId, widget, docValue) => {
        const workflowId = this.projectingWorkflowId
        const held =
          workflowId !== null &&
          this.localWrites.get(workflowId)?.holds(nodeId, widget, docValue)
        if (held) {
          recordDevEvent('local_widget_write_held', {
            node_id: nodeId,
            name: widget
          })
        }
        return held ?? false
      }
    })
  }

  noteLocalWrites(
    operations: readonly GraphOperation[],
    workflowId: string
  ): void {
    const writes = this.localWrites.get(workflowId) ?? new LocalWidgetWrites()
    writes.note(operations)
    this.localWrites.set(workflowId, writes)
  }

  settleLocalWrites(
    operations: readonly GraphOperation[],
    workflowId: string
  ): void {
    this.localWrites.get(workflowId)?.settle(operations)
  }

  bind(workflowId: string, follower: FollowerDoc): void {
    if (this.targets.get(workflowId)?.follower === follower) return
    this.unbind(workflowId)
    this.targets.set(workflowId, {
      follower,
      collector: new DocChangeCollector(follower.doc),
      reportedPendingNodes: new Map(),
      failedProjections: [],
      deferred: 'none'
    })
  }

  unbind(workflowId: string): void {
    const target = this.targets.get(workflowId)
    if (!target) return
    target.collector.destroy()
    this.targets.delete(workflowId)
  }

  applyFrame(
    update: DocUpdate & Partial<Pick<ClassifiedDocUpdate, 'catchUp'>>
  ): FrameOutcome {
    const target = this.targets.get(update.workflowId)
    if (!target) return { applied: false, nodes: EMPTY_DELTA }
    if (!this.getGraph()) {
      target.deferred =
        update.catchUp === true && target.deferred !== 'mixed'
          ? 'catch-up'
          : 'mixed'
      const changes = target.collector.peek()
      return { applied: false, nodes: pendingNodeDelta(target, changes) }
    }
    const changes = target.collector.take()
    target.reportedPendingNodes.clear()
    target.deferred = 'none'
    return this.apply(
      update.workflowId,
      target,
      changes,
      {
        actor: update.actor ?? 'agent-remote',
        opIds: update.opIds?.filter((id) => id.length > 0) ?? [],
        liveAgentTurn: isLiveAgentUpdate(update),
        catchUp: update.catchUp === true
      },
      this.takeApplyMode(update.workflowId)
    )
  }

  applyCollected(workflowId: string): FrameOutcome {
    const target = this.targets.get(workflowId)
    if (!target || !this.getGraph())
      return { applied: false, nodes: EMPTY_DELTA }
    target.reportedPendingNodes.clear()
    const catchUp = target.deferred === 'catch-up'
    target.deferred = 'none'
    return this.apply(
      workflowId,
      target,
      target.collector.take(),
      { actor: 'agent-collected', opIds: [], catchUp },
      this.takeApplyMode(workflowId)
    )
  }

  retryFailed(workflowId: string): {
    applied: true
    createdNodeIds: NodeId[]
    failureCount: number
  } | null {
    const target = this.targets.get(workflowId)
    if (!target || target.failedProjections.length === 0 || !this.getGraph())
      return null
    const createdNodeIds: NodeId[] = []
    while (target.failedProjections.length > 0) {
      const failed = target.failedProjections[0]
      const outcome = this.project(
        workflowId,
        target,
        changesAgainstDoc(target.follower.doc, failed.changes),
        failed.context,
        failed.mode
      )
      createdNodeIds.push(...outcome.createdNodeIds)
      if (outcome.failureCount > 0)
        return {
          applied: true,
          createdNodeIds,
          failureCount: outcome.failureCount
        }
      target.failedProjections.shift()
    }
    return { applied: true, createdNodeIds, failureCount: 0 }
  }

  hasPendingFailure(workflowId: string): boolean {
    return (this.targets.get(workflowId)?.failedProjections.length ?? 0) > 0
  }

  revertRejected(workflowId: string, ops: readonly Op[]): FrameOutcome {
    this.settleLocalWrites(ops, workflowId)
    const target = this.targets.get(workflowId)
    if (!target || ops.length === 0 || !this.getGraph())
      return { applied: false, nodes: EMPTY_DELTA }
    return this.apply(
      workflowId,
      target,
      changesForRejectedOps(target.follower.doc, ops),
      {
        actor: 'agent:revert',
        opIds: ops.map((op) => op.op_id)
      }
    )
  }

  replaceOnNextFrame(workflowId: string): void {
    const target = this.targets.get(workflowId)
    target?.collector.discard()
    target?.reportedPendingNodes.clear()
    if (target) {
      target.failedProjections.length = 0
      target.deferred = 'none'
    }
    this.replacedLineages.add(workflowId)
    this.localWrites.delete(workflowId)
  }

  private takeApplyMode(workflowId: string): ApplyMode {
    return this.replacedLineages.delete(workflowId) ? 'replace' : 'merge'
  }

  discardPending(workflowId: string): DocNodeDelta {
    const target = this.targets.get(workflowId)
    if (!target) return EMPTY_DELTA
    const changes = target.collector.take()
    target.reportedPendingNodes.clear()
    target.deferred = 'none'
    this.localWrites
      .get(workflowId)
      ?.settleAgainst((nodeId, widget) =>
        readDocWidgetValue(target.follower.doc, nodeId, widget)
      )
    return docNodeDelta(changes)
  }

  destroy(): void {
    for (const workflowId of Array.from(this.targets.keys()))
      this.unbind(workflowId)
    this.replacedLineages.clear()
    this.localWrites.clear()
  }

  private apply(
    workflowId: string,
    target: BoundTarget,
    changes: FrameChanges,
    context: RemoteApplyContext,
    mode: ApplyMode = 'merge'
  ): Extract<FrameOutcome, { applied: true }> {
    const outcome = this.project(workflowId, target, changes, context, mode)
    if (outcome.failureCount > 0)
      target.failedProjections.push({ changes, context, mode })
    return outcome
  }

  private project(
    workflowId: string,
    target: BoundTarget,
    changes: FrameChanges,
    context: RemoteApplyContext,
    mode: ApplyMode
  ): Extract<FrameOutcome, { applied: true }> {
    const previous = this.projectingWorkflowId
    this.projectingWorkflowId = workflowId
    const { createdNodeIds, failureCount } = (() => {
      try {
        return this.applier.applyChanges(
          target.follower.doc,
          changes,
          context,
          mode
        )
      } finally {
        this.projectingWorkflowId = previous
      }
    })()
    if (createdNodeIds.length > 0) {
      recordDevEvent('agent_node_adapters_materialized', {
        workflowId,
        nodeIds: createdNodeIds
      })
    }
    return {
      applied: true,
      hadChanges: mode === 'replace' || hasFrameChanges(changes),
      nodes: docNodeDelta(changes),
      createdNodeIds,
      failureCount
    }
  }
}
