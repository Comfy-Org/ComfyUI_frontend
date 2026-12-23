import { hasAppliedOp, linksMap, nodesMap } from '@comfyorg/comfy-multi-player'
import type { Op } from '@comfyorg/comfy-multi-player'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type * as Y from 'yjs'

import type { LGraph } from '@/lib/litegraph/src/litegraph'

import { recordDevEvent } from './crdtLog'
import { DocChangeCollector } from './docChangeCollector'
import type { DocUpdate } from './docFrameClient'
import type { FollowerDoc } from './followerDoc'
import type { GraphOperation } from './graphOperations'
import type { ClassifiedDocUpdate } from './layoutFollowerBridge'
import { isLiveAgentUpdate } from './layoutFollowerBridge'
import {
  LiveGraphApplier,
  readDocLink,
  readDocWidgetValue,
} from './liveGraphApplier'
import type {
  ApplyMode,
  ApplyResult,
  FrameChanges,
  LiveGraphApplierDeps,
  NodeChange,
  RemoteApplyContext,
} from './liveGraphApplier'
import { LocalWidgetWrites } from './localWidgetWrites'
import {
  addressedLinkInputs,
  changesForRejectedOps,
  linkInputKey,
  withoutOwnedInputs,
} from './rejectedOpChanges'
import type { OwnsLinkInput } from './rejectedOpChanges'
import { hasReadableSchema } from './schemaGuard'

export interface HeldLinkTarget {
  nodeId: string
  inputName: string
}

const NO_OWNED_INPUTS: OwnsLinkInput = () => false

interface BoundTarget {
  follower: FollowerDoc
  collector: DocChangeCollector
  reportedPendingNodes: Map<string, NodeChange>
  failedProjections: FailedProjection[]
  unreportedCreatedNodeIds: NodeId[]
  deferred: 'none' | 'catch-up' | 'stored' | 'mixed'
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
      failureKinds: ApplyResult['failureKinds']
    }

type RetryOutcome = Pick<
  Extract<FrameOutcome, { applied: true }>,
  'applied' | 'createdNodeIds' | 'failureCount'
>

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

function linkChanges(links: ReadonlySet<string>): FrameChanges {
  return { nodes: new Map(), widgets: new Map(), resyncNodes: new Map(), links }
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
    changes.interiorAdds,
    changes.interiorLinkAdds,
    changes.groups,
  ]
  return collections.some((collection) => collection && collection.size > 0)
}

function pendingNodeDelta(target: BoundTarget, changes: FrameChanges) {
  const frameNodes = new Map(
    [...changes.nodes].filter(
      ([id, change]) => target.reportedPendingNodes.get(id) !== change,
    ),
  )
  target.reportedPendingNodes = new Map(changes.nodes)
  return docNodeDelta({ ...changes, nodes: frameNodes })
}

export type SettleLocalWritesOptions = {
  operations: readonly Op[]
  workflowId: string
  readBack?: boolean
}

export class AgentCrdtProjection {
  private readonly targets = new Map<string, BoundTarget>()
  private readonly replacedLineages = new Set<string>()
  private readonly localWrites = new Map<string, LocalWidgetWrites>()
  private readonly heldLinks = new Map<string, Map<string, HeldLinkTarget>>()
  private projectingWorkflowId: string | null = null
  private readonly applier: LiveGraphApplier

  constructor(
    private readonly getGraph: () => LGraph | null,
    deps: Omit<LiveGraphApplierDeps, 'getGraph' | 'holdsLocalWrite'> = {},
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
            name: widget,
          })
        }
        return held ?? false
      },
      holdsLocalLink: (input) => {
        const workflowId = this.projectingWorkflowId
        const held = deps.holdsLocalLink?.(input) ?? false
        if (!held || workflowId === null) return held
        const links =
          this.heldLinks.get(workflowId) ?? new Map<string, HeldLinkTarget>()
        const key = String(input.linkId)
        if (!links.has(key)) {
          recordDevEvent('local_link_write_held', {
            node_id: input.nodeId,
            name: input.inputName,
          })
        }
        links.set(key, { nodeId: input.nodeId, inputName: input.inputName })
        this.heldLinks.set(workflowId, links)
        return held
      },
    })
  }

  noteLocalWrites(
    operations: readonly GraphOperation[],
    workflowId: string,
  ): void {
    const writes = this.localWrites.get(workflowId) ?? new LocalWidgetWrites()
    writes.note(operations)
    this.localWrites.set(workflowId, writes)
  }

  settleLocalWrites({
    operations,
    workflowId,
    readBack = false,
  }: SettleLocalWritesOptions): Extract<
    FrameOutcome,
    { applied: true }
  > | null {
    const turnedAway = this.localWrites.get(workflowId)?.settle(operations)
    const target = this.targets.get(workflowId)
    if (!readBack || !turnedAway?.length || !target || !this.getGraph())
      return null
    const doc = target.follower.doc
    if (!hasReadableSchema(doc)) return null
    const missed = turnedAway.filter((op) => hasAppliedOp(doc, op.op_id))
    if (missed.length === 0) return null
    return this.apply(workflowId, target, changesForRejectedOps(doc, missed), {
      actor: 'agent:settle',
      opIds: [],
    })
  }

  replayHeldLinks(
    workflowId: string,
    input: HeldLinkTarget,
    ownsInput: OwnsLinkInput = NO_OWNED_INPUTS,
  ): Extract<FrameOutcome, { applied: true }> | null {
    const target = this.targets.get(workflowId)
    if (!target || !this.getGraph()) return null
    const doc = target.follower.doc
    const held = this.takeHeldLinks(
      workflowId,
      doc,
      (_, link) =>
        link.nodeId === input.nodeId && link.inputName === input.inputName,
    )
    const links = withoutOwnedInputs(doc, held, ownsInput)
    if (links.size === 0) return null
    return this.apply(workflowId, target, linkChanges(links), {
      actor: 'agent:settle',
      opIds: [],
    })
  }

  private takeHeldLinks(
    workflowId: string,
    doc: Y.Doc,
    matches: (key: string, link: HeldLinkTarget) => boolean,
  ): Set<string> {
    const held = this.heldLinks.get(workflowId)
    if (!held) return new Set()
    const taken = [...held].filter(([key, link]) => matches(key, link))
    for (const [key] of taken) held.delete(key)
    if (held.size === 0) this.heldLinks.delete(workflowId)
    if (!hasReadableSchema(doc)) return new Set()
    const docLinks = linksMap(doc)
    return new Set(taken.flatMap(([key]) => (docLinks.has(key) ? [key] : [])))
  }

  bind(workflowId: string, follower: FollowerDoc): void {
    if (this.targets.get(workflowId)?.follower === follower) return
    this.unbind(workflowId)
    this.targets.set(workflowId, {
      follower,
      collector: new DocChangeCollector(follower.doc),
      reportedPendingNodes: new Map(),
      failedProjections: [],
      unreportedCreatedNodeIds: [],
      deferred: 'none',
    })
  }

  unbind(workflowId: string): void {
    const target = this.targets.get(workflowId)
    if (!target) return
    target.collector.destroy()
    this.targets.delete(workflowId)
    this.heldLinks.delete(workflowId)
  }

  applyFrame(
    update: DocUpdate &
      Partial<Pick<ClassifiedDocUpdate, 'catchUp' | 'beforeSubscribeAck'>>,
  ): FrameOutcome {
    const target = this.targets.get(update.workflowId)
    if (!target) return { applied: false, nodes: EMPTY_DELTA }
    const storedBeforeAck =
      update.beforeSubscribeAck === true && update.actor === undefined
    const mixed =
      target.deferred === 'mixed' || (!update.catchUp && !storedBeforeAck)
    const catchUp =
      !mixed && update.catchUp === true && target.deferred !== 'stored'
    if (!this.getGraph()) {
      target.deferred = mixed ? 'mixed' : catchUp ? 'catch-up' : 'stored'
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
        catchUp,
        storedBeforeAck: !mixed && !catchUp,
      },
      this.takeApplyMode(update.workflowId),
    )
  }

  applyCollected(workflowId: string): FrameOutcome {
    const target = this.targets.get(workflowId)
    if (!target || !this.getGraph())
      return { applied: false, nodes: EMPTY_DELTA }
    target.reportedPendingNodes.clear()
    const catchUp = target.deferred === 'catch-up'
    const storedBeforeAck = target.deferred === 'stored'
    target.deferred = 'none'
    return this.apply(
      workflowId,
      target,
      target.collector.take(),
      { actor: 'agent-collected', opIds: [], catchUp, storedBeforeAck },
      this.takeApplyMode(workflowId),
    )
  }

  retryFailed(workflowId: string): RetryOutcome | null {
    const target = this.targets.get(workflowId)
    if (!target || target.failedProjections.length === 0 || !this.getGraph())
      return null
    const createdNodeIds = target.unreportedCreatedNodeIds.splice(0)
    let failureCount = 0
    let completed = false
    const stillFailing: FailedProjection[] = []
    const queued = target.failedProjections.splice(0)
    let index = 0
    try {
      for (; index < queued.length; index++) {
        const failed = queued[index]
        const outcome = this.project(
          workflowId,
          target,
          changesAgainstDoc(target.follower.doc, failed.changes),
          failed.context,
          failed.mode,
        )
        createdNodeIds.push(...outcome.createdNodeIds)
        if (outcome.failureCount === 0) continue
        failureCount += outcome.failureCount
        stillFailing.push(failed)
      }
      completed = true
    } finally {
      if (!completed) target.unreportedCreatedNodeIds.push(...createdNodeIds)
      target.failedProjections.unshift(...stillFailing, ...queued.slice(index))
    }
    return { applied: true, createdNodeIds, failureCount }
  }

  hasPendingFailure(workflowId: string): boolean {
    return (this.targets.get(workflowId)?.failedProjections.length ?? 0) > 0
  }

  revertRejected(
    workflowId: string,
    ops: readonly Op[],
    ownsInput: OwnsLinkInput = NO_OWNED_INPUTS,
    newer: readonly Op[] = [],
  ): FrameOutcome {
    this.settleLocalWrites({ operations: ops, workflowId })
    const target = this.targets.get(workflowId)
    if (!target || ops.length === 0 || !this.getGraph())
      return { applied: false, nodes: EMPTY_DELTA }
    const doc = target.follower.doc
    const rejected = changesForRejectedOps(doc, ops, ownsInput, {
      newer,
      docInteriorId: (definitionId, liveId, docTypes) =>
        this.applier.docInteriorId(definitionId, liveId, docTypes),
    })
    const addressed = addressedLinkInputs(ops)
    const held = this.takeHeldLinks(workflowId, doc, (key) => {
      const link = readDocLink(doc, key)
      return (
        link !== null &&
        addressed.has(linkInputKey(link.target, link.targetSlot))
      )
    })
    const changes: FrameChanges = {
      ...rejected,
      links: new Set([
        ...rejected.links,
        ...withoutOwnedInputs(doc, held, ownsInput),
      ]),
    }
    return this.apply(workflowId, target, changes, {
      actor: 'agent:revert',
      opIds: ops.map((op) => op.op_id),
    })
  }

  replaceOnNextFrame(workflowId: string): void {
    const target = this.targets.get(workflowId)
    target?.collector.discard()
    target?.reportedPendingNodes.clear()
    if (target) {
      target.failedProjections.length = 0
      target.unreportedCreatedNodeIds.length = 0
      target.deferred = 'none'
    }
    this.replacedLineages.add(workflowId)
    this.localWrites.delete(workflowId)
    this.heldLinks.delete(workflowId)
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
        readDocWidgetValue(target.follower.doc, nodeId, widget),
      )
    return docNodeDelta(changes)
  }

  destroy(): void {
    for (const workflowId of Array.from(this.targets.keys()))
      this.unbind(workflowId)
    this.replacedLineages.clear()
    this.localWrites.clear()
    this.heldLinks.clear()
  }

  private apply(
    workflowId: string,
    target: BoundTarget,
    changes: FrameChanges,
    context: RemoteApplyContext,
    mode: ApplyMode = 'merge',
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
    mode: ApplyMode,
  ): Extract<FrameOutcome, { applied: true }> {
    const previous = this.projectingWorkflowId
    this.projectingWorkflowId = workflowId
    const { createdNodeIds, failureCount, failureKinds } = (() => {
      try {
        return this.applier.applyChanges(
          target.follower.doc,
          changes,
          context,
          mode,
        )
      } finally {
        this.projectingWorkflowId = previous
      }
    })()
    if (createdNodeIds.length > 0) {
      recordDevEvent('agent_node_adapters_materialized', {
        workflowId,
        nodeIds: createdNodeIds,
      })
    }
    return {
      applied: true,
      hadChanges: mode === 'replace' || hasFrameChanges(changes),
      nodes: docNodeDelta(changes),
      createdNodeIds,
      failureCount,
      failureKinds,
    }
  }
}
