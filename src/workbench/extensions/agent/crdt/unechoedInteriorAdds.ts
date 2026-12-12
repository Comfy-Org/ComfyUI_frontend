import type * as Y from 'yjs'

import type { InteriorNodeRoute } from './agentSubgraphDefinitions'
import {
  docAdmitsInteriorHost,
  docHoldsInteriorNode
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
}

/**
 * Interior `add_node`s this tab sent, per document, until the document
 * echoes them, the host refuses them, or the document is replaced.
 */
export function createUnechoedInteriorAdds(): UnechoedInteriorAdds {
  const byDoc = new WeakMap<Y.Doc, Map<string, string>>()

  function sentTo(doc: Y.Doc): Map<string, string> {
    const sent = byDoc.get(doc) ?? new Map<string, string>()
    byDoc.set(doc, sent)
    return sent
  }

  function holds(doc: Y.Doc, route: InteriorNodeRoute): boolean {
    const sent = byDoc.get(doc)
    if (sent?.get(route.interiorNodeId) !== route.hostId) return false
    if (docHoldsInteriorNode(doc, route.definitionId, route.interiorNodeId)) {
      sent.delete(route.interiorNodeId)
      return false
    }
    return docAdmitsInteriorHost(doc, route.hostId, route.definitionId)
  }

  return {
    noteSent(doc, operations) {
      for (const operation of operations)
        if (operation.op === 'add_node' && operation.path?.length === 1)
          sentTo(doc).set(String(operation.node_id), String(operation.path[0]))
    },
    settle(doc, outcome) {
      if (outcome.state === 'unacknowledged') return
      if (outcome.state === 'unconfirmed') return
      const accepted =
        outcome.state === 'acknowledged'
          ? new Set([...outcome.result.applied, ...outcome.result.skipped])
          : new Set<string>()
      const sent = byDoc.get(doc)
      for (const op of outcome.ops)
        if (op.op === 'add_node' && op.path && !accepted.has(op.op_id))
          sent?.delete(String(op.node_id))
    },
    holds,
    take(doc, route) {
      if (!holds(doc, route)) return false
      byDoc.get(doc)?.delete(route.interiorNodeId)
      return true
    }
  }
}
