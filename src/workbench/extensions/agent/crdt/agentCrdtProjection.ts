import { hasAppliedOp, linksMap, nodesMap } from '@comfyorg/comfy-multi-player'
import type { Op } from '@comfyorg/comfy-multi-player'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type * as Y from 'yjs'

import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'

import {
  readSubgraphInteriorLinks,
  readSubgraphInteriorTypes,
} from './agentSubgraphDefinitions'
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
  DocumentAbsence,
  FrameChanges,
  LiveGraphApplierDeps,
  NodeChange,
  RemoteApplyContext,
} from './liveGraphApplier'
import { LocalWidgetWrites } from './localWidgetWrites'
import type { InteriorAddress } from './localWidgetWrites'
import {
  addressedLinkInputs,
  changesForRejectedOps,
  interiorWidgetReader,
  linkInputKey,
  withoutOwnedInputs,
} from './rejectedOpChanges'
import type { DocInteriorId, OwnsLinkInput } from './rejectedOpChanges'
import { hasReadableSchema } from './schemaGuard'

/** The live input a held document link targets. */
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

/**
 * Document node entries a projection outcome reports as added and removed.
 * Not necessarily one frame's: `applyCollected` reports a whole collected
 * batch, and the no-graph `applyFrame` path omits entries already reported
 * on an earlier pending frame (`reportedPendingNodes`).
 */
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

interface ProjectedFrame {
  outcome: Extract<FrameOutcome, { applied: true }>
  settledInteriorLinks: ApplyResult['settledInteriorLinks']
  recoveredAdditions: ApplyResult['recoveredAdditions']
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

function withoutSettledLinks(
  changes: FrameChanges,
  settled: ApplyResult['settledInteriorLinks'],
): FrameChanges {
  if (!changes.interiorLinkAdds?.size || !settled.size) return changes
  const interiorLinkAdds = new Map<string, ReadonlySet<string>>()
  for (const [definitionId, keys] of changes.interiorLinkAdds) {
    const done = settled.get(definitionId)
    const left = done ? [...keys].filter((key) => !done.has(key)) : [...keys]
    if (left.length > 0) interiorLinkAdds.set(definitionId, new Set(left))
  }
  return { ...changes, interiorLinkAdds }
}

/**
 * `changes` with its recovered keys replaced by what recovery decided, so a
 * retry rebuilds what failed instead of deciding again against a canvas the
 * failed attempt already changed.
 */
function withRecoveryDecided(
  changes: FrameChanges,
  decided: ApplyResult['recoveredAdditions'],
): FrameChanges {
  if (!decided) return changes
  return {
    ...changes,
    interiorAdds: decided.interiorAdds,
    interiorLinkAdds: decided.interiorLinkAdds,
    interiorRecoveredAdds: undefined,
    interiorRecoveredLinkAdds: undefined,
  }
}

function linkChanges(links: ReadonlySet<string>): FrameChanges {
  return { nodes: new Map(), widgets: new Map(), resyncNodes: new Map(), links }
}

function liveInteriorAt(
  root: LGraph,
  path: readonly string[],
): InteriorAddress | null {
  let graph: LGraph = root
  for (const [index, id] of path.entries()) {
    const node = graph.getNodeById(toNodeId(id))
    if (!node) return null
    if (index === path.length - 1)
      return graph.isRootGraph
        ? null
        : { definitionId: graph.id, nodeId: String(node.id) }
    if (!node.isSubgraphNode()) return null
    graph = node.subgraph
  }
  return null
}

/** The live subgraph definition the container at `path` opens, if any. */
function liveDefinitionAt(
  root: LGraph,
  path: readonly string[],
): string | null {
  let graph: LGraph = root
  for (const id of path) {
    const node = graph.getNodeById(toNodeId(id))
    if (!node?.isSubgraphNode()) return null
    graph = node.subgraph
  }
  return graph.isRootGraph ? null : graph.id
}

/** A restored interior deletion still out for judgement. */
interface HeldInteriorDelete extends InteriorAddress {
  opId: string
}

function heldDeleteKey(definitionId: string, nodeId: string): string {
  return JSON.stringify([definitionId, nodeId])
}

/** The hold a restored interior `delete_node` places, if `op` is one. */
function restoredDeleteHold(root: LGraph, op: Op): HeldInteriorDelete | null {
  if (op.op !== 'delete_node' || !op.path?.length) return null
  const definitionId = liveDefinitionAt(root, op.path.map(String))
  if (definitionId === null) return null
  return { definitionId, nodeId: String(op.node_id), opId: op.op_id }
}

function addKeyed(
  keyed: Map<string, Set<string>>,
  definitionId: string,
  id: string,
): void {
  const ids = keyed.get(definitionId) ?? new Set<string>()
  ids.add(id)
  keyed.set(definitionId, ids)
}

/**
 * The frame that builds again each lifted interior the document still holds,
 * with its links, or null when the document holds none of them.
 */
function rebuildChanges(
  doc: Y.Doc,
  lifted: readonly InteriorAddress[],
): FrameChanges | null {
  const types = readSubgraphInteriorTypes(doc)
  const docLinks = readSubgraphInteriorLinks(doc)
  const interiorAdds = new Map<string, Set<string>>()
  const interiorLinkAdds = new Map<string, Set<string>>()
  for (const { definitionId, nodeId } of lifted) {
    if (!types.get(definitionId)?.has(nodeId)) continue
    addKeyed(interiorAdds, definitionId, nodeId)
    for (const [key, link] of docLinks.get(definitionId) ?? [])
      if (link.origin === nodeId || link.target === nodeId)
        addKeyed(interiorLinkAdds, definitionId, key)
  }
  if (!interiorAdds.size) return null
  return { ...linkChanges(new Set()), interiorAdds, interiorLinkAdds }
}

function interiorAddressOf(node: LGraphNode): InteriorAddress | null {
  const graph = node.graph
  if (!graph || graph.isRootGraph) return null
  return { definitionId: graph.id, nodeId: String(node.id) }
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
    changes.interiorLinkDeletes,
    changes.interiorUnpairedDeletes,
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

/**
 * Projects a follower document onto the live graph through the graph API.
 * One collector per bound workflow records what each delivered frame changed;
 * the applier replays those changes as ordinary graph operations.
 */
export class AgentCrdtProjection {
  private readonly targets = new Map<string, BoundTarget>()
  private readonly replacedLineages = new Set<string>()
  private readonly localWrites = new Map<string, LocalWidgetWrites>()
  private readonly heldLinks = new Map<string, Map<string, HeldLinkTarget>>()
  private readonly heldDeletes = new Map<
    string,
    Map<string, HeldInteriorDelete>
  >()
  private projectingWorkflowId: string | null = null
  private readonly applier: LiveGraphApplier
  /** Interior pairing read against `doc`, so position and widgets count. */
  private docInteriorIdIn(doc: Y.Doc): DocInteriorId {
    return (definitionId, liveId, types) =>
      this.applier.docInteriorId(definitionId, liveId, types, doc)
  }

  constructor(
    private readonly getGraph: () => LGraph | null,
    deps: Omit<
      LiveGraphApplierDeps,
      | 'getGraph'
      | 'holdsLocalWrite'
      | 'holdsLocalInteriorWrite'
      | 'releaseLocalInteriorWrites'
      | 'holdsLocalInteriorDelete'
    > = {},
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
      holdsLocalInteriorWrite: (node, widget, docValue) => {
        const workflowId = this.projectingWorkflowId
        const address = interiorAddressOf(node)
        const held =
          workflowId !== null &&
          address !== null &&
          this.localWrites
            .get(workflowId)
            ?.holdsInterior(address, widget, docValue)
        if (held) {
          recordDevEvent('local_widget_write_held', {
            node_id: node.id,
            name: widget,
          })
        }
        return held ?? false
      },
      releaseLocalInteriorWrites: (node) => {
        const workflowId = this.projectingWorkflowId
        const address = interiorAddressOf(node)
        if (workflowId === null || address === null) return
        this.localWrites.get(workflowId)?.releaseInterior(address)
      },
      holdsLocalInteriorDelete: (definitionId, nodeId) => {
        const workflowId = this.projectingWorkflowId
        const held =
          workflowId !== null &&
          (this.heldDeletes
            .get(workflowId)
            ?.has(heldDeleteKey(definitionId, nodeId)) ??
            false)
        if (held) {
          recordDevEvent('local_interior_delete_held', {
            node_id: nodeId,
            definition_id: definitionId,
          })
        }
        return held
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

  /**
   * Local edits on their way to the host. A frame's value for one of these
   * registers is held back until the document holds the local value; see
   * `LocalWidgetWrites`.
   */
  noteLocalWrites(
    operations: readonly GraphOperation[],
    workflowId: string,
  ): void {
    const writes = this.localWrites.get(workflowId) ?? new LocalWidgetWrites()
    const root = this.getGraph()?.rootGraph
    writes.note(operations, (path) =>
      root ? liveInteriorAt(root, path) : null,
    )
    this.localWrites.set(workflowId, writes)
  }

  /**
   * Interior deletions an earlier page of this tab sent and the host never
   * judged, restored for resending. Until each is judged, a frame that would
   * build the deleted interior (the catch-up of a host that never received
   * the deletion) leaves it off the canvas. Only the interior the op names is
   * held, by document id; other nodes of the same type are untouched.
   */
  holdRestoredDeletes(ops: readonly Op[], workflowId: string): void {
    const root = this.getGraph()?.rootGraph
    if (!root) return
    const held =
      this.heldDeletes.get(workflowId) ?? new Map<string, HeldInteriorDelete>()
    for (const op of ops) {
      const hold = restoredDeleteHold(root, op)
      if (hold) held.set(heldDeleteKey(hold.definitionId, hold.nodeId), hold)
    }
    if (held.size) this.heldDeletes.set(workflowId, held)
  }

  /**
   * Lifts the hold on the restored deletions among `ops` once the host has
   * judged them. A deletion the host did not apply leaves the interior in the
   * document, so it is built again rather than left missing from the canvas.
   */
  settleRestoredDeletes(
    workflowId: string,
    ops: readonly Op[],
    applied: ReadonlySet<string>,
  ): Extract<FrameOutcome, { applied: true }> | null {
    const lifted = this.liftRestoredDeletes(workflowId, ops, applied)
    const target = this.targets.get(workflowId)
    if (!lifted.length || !target || !this.getGraph()) return null
    const doc = target.follower.doc
    if (!hasReadableSchema(doc)) return null
    const changes = rebuildChanges(doc, lifted)
    if (!changes) return null
    return this.apply(workflowId, target, changes, {
      actor: 'agent:settle',
      opIds: lifted.map((hold) => hold.opId),
    })
  }

  /** Drops the holds `ops` settled; returns those the host did not apply. */
  private liftRestoredDeletes(
    workflowId: string,
    ops: readonly Op[],
    applied: ReadonlySet<string>,
  ): HeldInteriorDelete[] {
    const held = this.heldDeletes.get(workflowId)
    if (!held) return []
    const settled = new Set(ops.map((op) => op.op_id))
    const lifted: HeldInteriorDelete[] = []
    for (const [key, hold] of Array.from(held)) {
      if (!settled.has(hold.opId)) continue
      held.delete(key)
      if (!applied.has(hold.opId)) lifted.push(hold)
    }
    if (held.size === 0) this.heldDeletes.delete(workflowId)
    return lifted
  }

  /** Releases the hold on these ops; `readBack` replays turned-away values. */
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
    return this.apply(
      workflowId,
      target,
      changesForRejectedOps(doc, missed, undefined, {
        docInteriorId: this.docInteriorIdIn(doc),
        notedDefinition: this.notedDefinition(workflowId),
      }),
      {
        actor: 'agent:settle',
        opIds: [],
      },
    )
  }

  /**
   * Reads again the document links held back for `input` while its local
   * link edit was pending. The applier holds any that are still waiting; one
   * the document no longer carries is forgotten rather than removed from the
   * live graph, and one into an input a newer local edit owns is left alone.
   */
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

  /** Binding the same follower again keeps its collected, unapplied changes. */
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

  /**
   * Applies one delivered frame's changes to the live graph. Without a graph
   * the changes stay collected for `applyCollected` once one appears.
   */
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

  /**
   * Applies the changes collected while no graph could take them: frames
   * delivered before the graph loaded, or while its tab was inactive.
   * @returns the apply result for the whole collected batch.
   */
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

  /** Replays every failed frame oldest first; frames that fail again stay queued. */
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
        const { outcome, settledInteriorLinks } = this.project(
          workflowId,
          target,
          changesAgainstDoc(target.follower.doc, failed.changes),
          failed.context,
          failed.mode,
        )
        createdNodeIds.push(...outcome.createdNodeIds)
        if (outcome.failureCount === 0) continue
        failureCount += outcome.failureCount
        stillFailing.push({
          ...failed,
          changes: withoutSettledLinks(failed.changes, settledInteriorLinks),
        })
      }
      completed = true
    } finally {
      if (!completed) target.unreportedCreatedNodeIds.push(...createdNodeIds)
      target.failedProjections.unshift(...stillFailing, ...queued.slice(index))
    }
    return { applied: true, createdNodeIds, failureCount }
  }

  /**
   * What the live canvas holds that the bound document of `workflowId` lacks
   * (see {@link DocumentAbsence}). A catch-up applied in `merge` mode cannot
   * remove what the document deleted while the tab was away, so `none` is the
   * evidence that the canvas reflects the document. Deletions this tab's own
   * ops made are not counted as removals. `removed` when unbound.
   */
  canvasAbsenceFromDocument(workflowId: string): DocumentAbsence {
    const target = this.targets.get(workflowId)
    if (!target) return 'removed'
    return this.applier.absenceFrom(
      target.follower.doc,
      target.follower.ownDeletions,
    )
  }

  hasPendingFailure(workflowId: string): boolean {
    return (this.targets.get(workflowId)?.failedProjections.length ?? 0) > 0
  }

  /**
   * Ends the local-write holds of a rejected human batch and puts the
   * registers it claimed back the way the document has them. Only those
   * registers are touched: the rejection says nothing about the rest of the
   * live graph. An interior widget a `newer` pending op addresses is left
   * alone.
   * @returns the apply result for the rejected operations.
   */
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
      docInteriorId: this.docInteriorIdIn(doc),
      notedDefinition: this.notedDefinition(workflowId),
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
      rollback: true,
    })
  }

  private notedDefinition(
    workflowId: string,
  ): (op: GraphOperation) => string | undefined {
    return (op) => this.localWrites.get(workflowId)?.notedDefinition(op)
  }

  /**
   * Explicit lineage reset (`doc_reset`): the old lineage's undelivered
   * changes are dropped and the new lineage's first frame, which carries its
   * whole state, replaces the graph. Nothing is cleared before that frame
   * arrives, so a first mint of the canvas the user already sees changes
   * nothing visible.
   */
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
    this.heldDeletes.delete(workflowId)
  }

  private takeApplyMode(workflowId: string): ApplyMode {
    return this.replacedLineages.delete(workflowId) ? 'replace' : 'merge'
  }

  /**
   * Drops a frame the graph already holds, reporting what it changed in the
   * document. Such a frame is where the document catches up on local writes,
   * so their holds are settled against it.
   */
  discardPending(workflowId: string): DocNodeDelta {
    const target = this.targets.get(workflowId)
    if (!target) return EMPTY_DELTA
    const changes = target.collector.take()
    target.reportedPendingNodes.clear()
    target.deferred = 'none'
    this.localWrites
      .get(workflowId)
      ?.settleAgainst(
        (nodeId, widget) =>
          readDocWidgetValue(target.follower.doc, nodeId, widget),
        interiorWidgetReader(
          target.follower.doc,
          this.docInteriorIdIn(target.follower.doc),
        ),
      )
    return docNodeDelta(changes)
  }

  destroy(): void {
    for (const workflowId of Array.from(this.targets.keys()))
      this.unbind(workflowId)
    this.replacedLineages.clear()
    this.localWrites.clear()
    this.heldLinks.clear()
    this.heldDeletes.clear()
  }

  private apply(
    workflowId: string,
    target: BoundTarget,
    changes: FrameChanges,
    context: RemoteApplyContext,
    mode: ApplyMode = 'merge',
  ): Extract<FrameOutcome, { applied: true }> {
    const { outcome, settledInteriorLinks, recoveredAdditions } = this.project(
      workflowId,
      target,
      changes,
      context,
      mode,
    )
    if (outcome.failureCount > 0)
      target.failedProjections.push({
        changes: withoutSettledLinks(
          withRecoveryDecided(changes, recoveredAdditions),
          settledInteriorLinks,
        ),
        context,
        mode,
      })
    return outcome
  }

  private project(
    workflowId: string,
    target: BoundTarget,
    changes: FrameChanges,
    context: RemoteApplyContext,
    mode: ApplyMode,
  ): ProjectedFrame {
    const previous = this.projectingWorkflowId
    this.projectingWorkflowId = workflowId
    const {
      createdNodeIds,
      failureCount,
      failureKinds,
      settledInteriorLinks,
      recoveredAdditions,
    } = (() => {
      try {
        return this.applier.applyChanges(
          target.follower.doc,
          changes,
          context,
          mode,
          target.follower.ownDeletions,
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
      outcome: {
        applied: true,
        hadChanges: mode === 'replace' || hasFrameChanges(changes),
        nodes: docNodeDelta(changes),
        createdNodeIds,
        failureCount,
        failureKinds,
      },
      settledInteriorLinks,
      recoveredAdditions,
    }
  }
}
