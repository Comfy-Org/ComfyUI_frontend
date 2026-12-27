import { hasAppliedOp, nodesMap } from '@comfyorg/comfy-multi-player'
import type { Op } from '@comfyorg/comfy-multi-player'
import type * as Y from 'yjs'

import type { InteriorNodeRoute } from './agentSubgraphDefinitions'
import {
  docAdmitsInteriorHost,
  docHoldsInteriorNode,
  readSubgraphInteriorTypes,
} from './agentSubgraphDefinitions'
import type { BatchOutcome } from './opSender'

export interface UnechoedInteriorAdds {
  noteSent(doc: Y.Doc, operations: readonly Op[]): void
  settle(doc: Y.Doc, outcome: BatchOutcome): void
  /** Whether `doc` is still owed the echo of this tab's routed `add_node`. */
  holds(doc: Y.Doc, route: InteriorNodeRoute): boolean
  /** {@link holds}, then forgets the add so it routes at most one delete. */
  take(doc: Y.Doc, route: InteriorNodeRoute): boolean
  /** Whether a re-add lands after this tab's routed `delete_node` that `doc` has not echoed yet. */
  readds(doc: Y.Doc, route: InteriorNodeRoute): boolean
}

type SentKind = 'add_node' | 'delete_node'

interface SentOp {
  hostId: string
  opId: string
  followsDeleteOpId?: string
}

class SentInteriorOps {
  private readonly sent = {
    add_node: new Map<string, SentOp>(),
    delete_node: new Map<string, SentOp>(),
  }

  note(kind: SentKind, nodeId: string, hostId: string, opId: string): void {
    const followsDeleteOpId =
      kind === 'add_node' ? this.sent.delete_node.get(nodeId)?.opId : undefined
    this.sent[kind === 'add_node' ? 'delete_node' : 'add_node'].delete(nodeId)
    this.sent[kind].set(nodeId, { hostId, opId, followsDeleteOpId })
  }

  get(kind: SentKind, nodeId: string): SentOp | undefined {
    return this.sent[kind].get(nodeId)
  }

  forget(kind: SentKind, nodeId: string): void {
    this.sent[kind].delete(nodeId)
  }

  settle(kind: SentKind, nodeId: string, opId: string): void {
    const entry = this.sent[kind].get(nodeId)
    if (entry?.opId === opId) this.sent[kind].delete(nodeId)
    const readd = kind === 'delete_node' && this.sent.add_node.get(nodeId)
    if (readd && readd.followsDeleteOpId === opId)
      readd.followsDeleteOpId = undefined
  }
}

function isOwnIdOnly(doc: Y.Doc, route: InteriorNodeRoute): boolean {
  if (nodesMap(doc).has(route.interiorNodeId)) return false
  for (const [definitionId, types] of readSubgraphInteriorTypes(doc))
    if (definitionId !== route.definitionId && types.has(route.interiorNodeId))
      return false
  return true
}

function isInteriorNodeOp(
  op: Op,
): op is Extract<Op, { op: SentKind }> & { path: [string] } {
  return (
    (op.op === 'add_node' || op.op === 'delete_node') && op.path?.length === 1
  )
}

/** Tracks this tab's routed interior adds and deletes per document until each is echoed or settled. */
export function createUnechoedInteriorAdds(): UnechoedInteriorAdds {
  const byDoc = new WeakMap<Y.Doc, SentInteriorOps>()
  const settledBeforeNoted = new Set<string>()

  function holds(doc: Y.Doc, route: InteriorNodeRoute): boolean {
    const sent = byDoc.get(doc)
    const add = sent?.get('add_node', route.interiorNodeId)
    if (!sent || add?.hostId !== route.hostId) return false
    if (hasAppliedOp(doc, add.opId)) {
      sent.forget('add_node', route.interiorNodeId)
      return false
    }
    const present = docHoldsInteriorNode(
      doc,
      route.definitionId,
      route.interiorNodeId,
    )
    if (
      add.followsDeleteOpId !== undefined &&
      hasAppliedOp(doc, add.followsDeleteOpId)
    )
      add.followsDeleteOpId = undefined
    if (add.followsDeleteOpId !== undefined) {
      if (!present) add.followsDeleteOpId = undefined
    } else if (present) {
      sent.forget('add_node', route.interiorNodeId)
      return false
    }
    return docAdmitsInteriorHost(doc, route.hostId, route.definitionId)
  }

  return {
    noteSent(doc, operations) {
      for (const operation of operations) {
        if (!isInteriorNodeOp(operation)) continue
        if (settledBeforeNoted.has(operation.op_id)) continue
        const sent = byDoc.get(doc) ?? new SentInteriorOps()
        byDoc.set(doc, sent)
        sent.note(
          operation.op,
          String(operation.node_id),
          operation.path[0],
          operation.op_id,
        )
      }
      settledBeforeNoted.clear()
    },
    settle(doc, outcome) {
      if (outcome.state === 'unacknowledged') return
      if (outcome.state === 'unconfirmed') return
      const accepted =
        outcome.state === 'acknowledged'
          ? new Set([...outcome.result.applied, ...outcome.result.skipped])
          : new Set<string>()
      const sent = byDoc.get(doc)
      for (const op of outcome.ops) {
        if (!isInteriorNodeOp(op) || accepted.has(op.op_id)) continue
        const nodeId = String(op.node_id)
        if (!sent?.get(op.op, nodeId)) settledBeforeNoted.add(op.op_id)
        sent?.settle(op.op, nodeId, op.op_id)
      }
    },
    holds,
    take(doc, route) {
      if (!holds(doc, route)) return false
      byDoc.get(doc)?.forget('add_node', route.interiorNodeId)
      return true
    },
    readds(doc, route) {
      const sent = byDoc.get(doc)
      const deletion = sent?.get('delete_node', route.interiorNodeId)
      if (!sent || deletion?.hostId !== route.hostId) return false
      if (
        hasAppliedOp(doc, deletion.opId) ||
        !docHoldsInteriorNode(doc, route.definitionId, route.interiorNodeId)
      ) {
        sent.forget('delete_node', route.interiorNodeId)
        return false
      }
      return (
        docAdmitsInteriorHost(doc, route.hostId, route.definitionId) &&
        isOwnIdOnly(doc, route)
      )
    },
  }
}
