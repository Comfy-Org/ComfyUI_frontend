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

interface SentInteriorOps {
  adds: Map<string, string>
  deletes: Map<string, string>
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

  function sentTo(doc: Y.Doc): SentInteriorOps {
    const sent = byDoc.get(doc) ?? { adds: new Map(), deletes: new Map() }
    byDoc.set(doc, sent)
    return sent
  }

  function holds(doc: Y.Doc, route: InteriorNodeRoute): boolean {
    const adds = byDoc.get(doc)?.adds
    if (adds?.get(route.interiorNodeId) !== route.hostId) return false
    if (docHoldsInteriorNode(doc, route.definitionId, route.interiorNodeId)) {
      adds.delete(route.interiorNodeId)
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
        const { adds, deletes } = sentTo(doc)
        const nodeId = String(operation.node_id)
        const hostId = String(operation.path[0])
        const [noted, superseded] =
          operation.op === 'add_node' ? [adds, deletes] : [deletes, adds]
        superseded.delete(nodeId)
        noted.set(nodeId, hostId)
      }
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
        if (op.op !== 'add_node' && op.op !== 'delete_node') continue
        if (!op.path || accepted.has(op.op_id)) continue
        const sentOps = op.op === 'add_node' ? sent?.adds : sent?.deletes
        sentOps?.delete(String(op.node_id))
      }
    },
    holds,
    take(doc, route) {
      if (!holds(doc, route)) return false
      byDoc.get(doc)?.adds.delete(route.interiorNodeId)
      return true
    },
    readds(doc, route) {
      const deletes = byDoc.get(doc)?.deletes
      if (deletes?.get(route.interiorNodeId) !== route.hostId) return false
      if (
        !docHoldsInteriorNode(doc, route.definitionId, route.interiorNodeId)
      ) {
        deletes.delete(route.interiorNodeId)
        return false
      }
      return (
        docAdmitsInteriorHost(doc, route.hostId, route.definitionId) &&
        isOwnIdOnly(doc, route)
      )
    }
  }
}
