import { nodesMap } from '@comfyorg/comfy-multi-player'
import type * as Y from 'yjs'

import type { InteriorNodeRoute } from './agentSubgraphDefinitions'
import {
  docAdmitsInteriorHost,
  docHoldsInteriorNode,
  readSubgraphInteriorTypes
} from './agentSubgraphDefinitions'
import type { GraphOperation } from './graphOperations'
import type { BatchOutcome } from './opSender'

export interface UnechoedInteriorAdds {
  noteSent(doc: Y.Doc, operations: readonly GraphOperation[]): void
  settle(doc: Y.Doc, outcome: BatchOutcome): void
  /** Whether `doc` is still owed the echo of this tab's routed `add_node`. */
  holds(doc: Y.Doc, route: InteriorNodeRoute): boolean
  /** {@link holds}, then forgets the add so it routes at most one delete. */
  take(doc: Y.Doc, route: InteriorNodeRoute): boolean
  /** Whether a re-add lands after this tab's routed `delete_node` that `doc` has not echoed yet. */
  readds(doc: Y.Doc, route: InteriorNodeRoute): boolean
}

type SentKind = 'add_node' | 'delete_node'

/** This tab's routed interior adds and deletes for one document: node id to host id. */
class SentInteriorOps {
  private readonly hosts = {
    add_node: new Map<string, string>(),
    delete_node: new Map<string, string>()
  }

  note(kind: SentKind, nodeId: string, hostId: string): void {
    this.hosts[kind === 'add_node' ? 'delete_node' : 'add_node'].delete(nodeId)
    this.hosts[kind].set(nodeId, hostId)
  }

  hostOf(kind: SentKind, nodeId: string): string | undefined {
    return this.hosts[kind].get(nodeId)
  }

  forget(kind: SentKind, nodeId: string): void {
    this.hosts[kind].delete(nodeId)
  }
}

function isOwnIdOnly(doc: Y.Doc, route: InteriorNodeRoute): boolean {
  if (nodesMap(doc).has(route.interiorNodeId)) return false
  for (const [definitionId, types] of readSubgraphInteriorTypes(doc))
    if (definitionId !== route.definitionId && types.has(route.interiorNodeId))
      return false
  return true
}

/**
 * Interior `add_node`s and `delete_node`s this tab sent, per document, until
 * the document echoes them, the host refuses them, or the document is
 * replaced.
 */
export function createUnechoedInteriorAdds(): UnechoedInteriorAdds {
  const byDoc = new WeakMap<Y.Doc, SentInteriorOps>()

  function holds(doc: Y.Doc, route: InteriorNodeRoute): boolean {
    const sent = byDoc.get(doc)
    if (sent?.hostOf('add_node', route.interiorNodeId) !== route.hostId)
      return false
    if (docHoldsInteriorNode(doc, route.definitionId, route.interiorNodeId)) {
      sent.forget('add_node', route.interiorNodeId)
      return false
    }
    return docAdmitsInteriorHost(doc, route.hostId, route.definitionId)
  }

  return {
    noteSent(doc, operations) {
      for (const operation of operations) {
        if (operation.op !== 'add_node' && operation.op !== 'delete_node')
          continue
        if (operation.path?.length !== 1) continue
        const sent = byDoc.get(doc) ?? new SentInteriorOps()
        byDoc.set(doc, sent)
        sent.note(
          operation.op,
          String(operation.node_id),
          String(operation.path[0])
        )
      }
    },
    settle(doc, outcome) {
      if (outcome.state === 'unacknowledged') return
      if (outcome.state === 'unconfirmed') return
      const accepted =
        outcome.state === 'acknowledged'
          ? new Set([...outcome.result.applied, ...outcome.result.skipped])
          : new Set<string>()
      for (const op of outcome.ops) {
        if (op.op !== 'add_node' && op.op !== 'delete_node') continue
        if (!op.path || accepted.has(op.op_id)) continue
        byDoc.get(doc)?.forget(op.op, String(op.node_id))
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
      if (sent?.hostOf('delete_node', route.interiorNodeId) !== route.hostId)
        return false
      if (
        !docHoldsInteriorNode(doc, route.definitionId, route.interiorNodeId)
      ) {
        sent.forget('delete_node', route.interiorNodeId)
        return false
      }
      return (
        docAdmitsInteriorHost(doc, route.hostId, route.definitionId) &&
        isOwnIdOnly(doc, route)
      )
    }
  }
}
