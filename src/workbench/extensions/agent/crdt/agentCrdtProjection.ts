import { hasAppliedOp, linksMap, nodesMap } from '@comfyorg/comfy-multi-player'
import type { Op } from '@comfyorg/comfy-multi-player'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type * as Y from 'yjs'

import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'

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
  readDocNodeField,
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
  failedRepair: FailedRepair | null
  unreportedCreatedNodeIds: NodeId[]
  unreportedRecovered: RemoteApplyContext[]
  deferred: 'none' | 'catch-up' | 'stored' | 'mixed'
}

/** Document links a configure repair could not put on the graph it ran on. */
interface FailedRepair {
  graph: LGraph
  links: ReadonlySet<string>
}

interface FailedProjection {
  changes: FrameChanges
  context: RemoteApplyContext
  mode: ApplyMode
  /** What a `replace` frame's first attempt set out to remove. */
  replacementRemovals?: ApplyResult['replacementRemovals']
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
  replacementRemovals: ApplyResult['replacementRemovals']
}

export type RetryOutcome = Pick<
  Extract<FrameOutcome, { applied: true }>,
  'applied' | 'createdNodeIds' | 'failureCount'
> & {
  /** Contexts of the queued frames this retry projected cleanly, oldest first. */
  recovered: readonly RemoteApplyContext[]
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
  return {
    nodes: new Map(),
    widgets: new Map(),
    resyncNodes: new Map(),
    links,
  }
}

/**
 * The live interior an interior write's host path addresses. On a path through
 * one root host the last segment is a document id, which `liveIdOf` maps to
 * the live interior holding it (another id when LiteGraph renumbered the node
 * on load). Deeper paths carry live ids.
 */
function liveInteriorAt(
  root: LGraph,
  path: readonly string[],
  liveIdOf: (definitionId: string, docId: string) => NodeId | undefined,
): InteriorAddress | null {
  let graph: LGraph = root
  for (const [index, id] of path.entries()) {
    const last = index === path.length - 1
    const liveId =
      last && path.length === 2 ? liveIdOf(graph.id, id) : toNodeId(id)
    const node = liveId === undefined ? null : graph.getNodeById(liveId)
    if (!node) return null
    if (last) return interiorAddressOf(node)
    if (!node.isSubgraphNode()) return null
    graph = node.subgraph
  }
  return null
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
      | 'holdsLocalField'
      | 'holdsLocalInteriorWrite'
      | 'releaseLocalInteriorWrites'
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
      holdsLocalField: (nodeId, field, docValue) => {
        const workflowId = this.projectingWorkflowId
        const held =
          workflowId !== null &&
          this.localWrites.get(workflowId)?.holdsField(nodeId, field, docValue)
        if (held) {
          recordDevEvent('local_node_field_write_held', {
            node_id: nodeId,
            name: field,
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
      releaseLocalInteriorWrites: (address) => {
        const workflowId = this.projectingWorkflowId
        if (workflowId === null) return
        this.localWrites.get(workflowId)?.releaseInterior(address)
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
      root
        ? liveInteriorAt(root, path, (definitionId, docId) =>
            this.applier.liveInteriorIdOf(definitionId, docId),
          )
        : null,
    )
    this.localWrites.set(workflowId, writes)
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
      failedRepair: null,
      unreportedCreatedNodeIds: [],
      unreportedRecovered: [],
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

  /** Applies changes collected while no graph could take them. */
  applyCollected(workflowId: string): FrameOutcome {
    const target = this.targets.get(workflowId)
    if (!target || !this.getGraph())
      return { applied: false, nodes: EMPTY_DELTA }
    target.reportedPendingNodes.clear()
    const catchUp = target.deferred === 'catch-up'
    const storedBeforeAck = target.deferred === 'stored'
    target.deferred = 'none'
    const collected = target.collector.take()
    return this.apply(
      workflowId,
      target,
      collected,
      { actor: 'agent-collected', opIds: [], catchUp, storedBeforeAck },
      this.takeApplyMode(workflowId),
    )
  }

  /**
   * Reconciles only root links that differ after the active graph was loaded.
   * This deliberately leaves collected frames and lineage-replacement state
   * untouched: graph configuration is not a delivered document frame.
   */
  reconcileLinks(
    workflowId: string,
    ownsInput: OwnsLinkInput = NO_OWNED_INPUTS,
  ): FrameOutcome {
    const target = this.targets.get(workflowId)
    const graph = this.getGraph()
    if (!target || !graph) return { applied: false, nodes: EMPTY_DELTA }
    const doc = target.follower.doc
    if (!hasReadableSchema(doc)) return { applied: false, nodes: EMPTY_DELTA }

    const docLinks = linksMap(doc)
    const candidates = withoutOwnedInputs(
      doc,
      [...docLinks.keys()].filter(
        (key) => !this.applier.documentLinkIsPresent(doc, key),
      ),
      ownsInput,
    )
    // A live endpoint whose id was reused by another node type is not the
    // node the document link names: never wire it, and keep the link unresolved.
    const reused = [...candidates].filter(
      (key) => !this.applier.documentLinkEndpointTypesMatch(doc, key),
    )
    const links = new Set(
      [...candidates].filter(
        (key) =>
          !reused.includes(key) &&
          !this.applier.documentLinkInputHeldLiveOnly(doc, key),
      ),
    )
    // Evidence of an earlier failure on this graph outlives a repair that
    // skips its link; only an attempt that succeeds, or hasFailedRepair, ends it.
    const carried = [
      ...(target.failedRepair?.graph === graph
        ? target.failedRepair.links
        : []),
    ].filter((key) => !links.has(key))
    const held = [...carried, ...reused]
    target.failedRepair =
      held.length > 0 ? { graph, links: new Set(held) } : null
    if (links.size === 0) return { applied: false, nodes: EMPTY_DELTA }
    const { outcome } = this.project(
      workflowId,
      target,
      linkChanges(links),
      {
        actor: 'agent:reconcile',
        opIds: [],
      },
      'merge',
    )
    // A missing endpoint skips connect without incrementing failureCount.
    const unresolved = [...links].filter(
      (key) => !this.applier.documentLinkIsPresent(doc, key),
    )
    if (unresolved.length > 0)
      target.failedRepair = {
        graph,
        links: new Set([...held, ...unresolved]),
      }
    return outcome
  }

  /**
   * Snapshot before reconciliation can discard evidence of a repaired link.
   */
  hasRecordedRepair(workflowId: string): boolean {
    return this.targets.get(workflowId)?.failedRepair != null
  }

  /**
   * Whether a failed configure repair still leaves a document link off the
   * graph it ran on. Read-only: it is never replayed, and it ends once the
   * links are present or gone from the document, or the graph is replaced.
   */
  hasFailedRepair(workflowId: string): boolean {
    const target = this.targets.get(workflowId)
    const repair = target?.failedRepair
    if (!target || !repair) return false
    const graph = this.getGraph()
    const doc = target.follower.doc
    if (graph === null || !hasReadableSchema(doc)) return true
    const docLinks = linksMap(doc)
    const unresolved =
      graph === repair.graph &&
      [...repair.links].some(
        (key) =>
          docLinks.has(key) && !this.applier.documentLinkIsPresent(doc, key),
      )
    if (!unresolved) target.failedRepair = null
    return unresolved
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
    const recovered = target.unreportedRecovered.splice(0)
    const queued = target.failedProjections.splice(0)
    let index = 0
    try {
      for (; index < queued.length; index++) {
        const failed = queued[index]
        const { outcome, settledInteriorLinks, replacementRemovals } =
          this.project(
            workflowId,
            target,
            changesAgainstDoc(target.follower.doc, failed.changes),
            failed.context,
            failed.mode,
            failed.replacementRemovals,
          )
        createdNodeIds.push(...outcome.createdNodeIds)
        if (outcome.failureCount === 0) {
          recovered.push(failed.context)
          continue
        }
        failureCount += outcome.failureCount
        stillFailing.push({
          ...failed,
          changes: withoutSettledLinks(failed.changes, settledInteriorLinks),
          replacementRemovals,
        })
      }
      completed = true
    } finally {
      if (!completed) {
        target.unreportedCreatedNodeIds.push(...createdNodeIds)
        target.unreportedRecovered.push(...recovered)
      }
      target.failedProjections.unshift(...stillFailing, ...queued.slice(index))
    }
    return { applied: true, createdNodeIds, failureCount, recovered }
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

  /** See {@link LiveGraphApplier.outboundInteriorId}. */
  outboundInteriorId(
    definitionId: string,
    liveId: string,
    liveType: string | undefined,
    docTypes: ReadonlyMap<string, string | undefined> | undefined,
  ): string | undefined {
    return this.applier.outboundInteriorId(
      definitionId,
      liveId,
      liveType,
      docTypes,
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
    this.applier.forgetInteriorPairingScopes()
    const target = this.targets.get(workflowId)
    target?.collector.discard()
    target?.reportedPendingNodes.clear()
    if (target) {
      target.failedProjections.length = 0
      target.failedRepair = null
      target.unreportedCreatedNodeIds.length = 0
      target.unreportedRecovered.length = 0
      target.deferred = 'none'
    }
    this.replacedLineages.add(workflowId)
    this.localWrites.delete(workflowId)
    this.heldLinks.delete(workflowId)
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
    this.applier.forgetDeletedInteriors(changes.interiorDeletes)
    target.reportedPendingNodes.clear()
    target.deferred = 'none'
    this.localWrites.get(workflowId)?.settleAgainst(
      (nodeId, widget) =>
        readDocWidgetValue(target.follower.doc, nodeId, widget),
      interiorWidgetReader(
        target.follower.doc,
        this.docInteriorIdIn(target.follower.doc),
      ),
      (nodeId, field) => readDocNodeField(target.follower.doc, nodeId, field),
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
    const {
      outcome,
      settledInteriorLinks,
      recoveredAdditions,
      replacementRemovals,
    } = this.project(workflowId, target, changes, context, mode)
    if (outcome.failureCount > 0)
      target.failedProjections.push({
        changes: withoutSettledLinks(
          withRecoveryDecided(changes, recoveredAdditions),
          settledInteriorLinks,
        ),
        context,
        mode,
        replacementRemovals,
      })
    return outcome
  }

  private project(
    workflowId: string,
    target: BoundTarget,
    changes: FrameChanges,
    context: RemoteApplyContext,
    mode: ApplyMode,
    retainedRemovals?: ApplyResult['replacementRemovals'],
  ): ProjectedFrame {
    const previous = this.projectingWorkflowId
    this.projectingWorkflowId = workflowId
    const {
      createdNodeIds,
      failureCount,
      failureKinds,
      settledInteriorLinks,
      recoveredAdditions,
      replacementRemovals,
    } = (() => {
      try {
        return this.applier.applyChanges(
          target.follower.doc,
          changes,
          context,
          mode,
          target.follower.ownDeletions,
          retainedRemovals,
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
      replacementRemovals,
    }
  }
}
