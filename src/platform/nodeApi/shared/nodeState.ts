import type { NodeId, NodeState } from '@/platform/extApi/types'

import { isKnownId, onRetire } from './identities'

/** A pack's memory per node: an entry goes when its id retires, and all go when `signal` aborts. */
export function createNodeState<T>(signal: AbortSignal): NodeState<T> {
  const entries = new Map<NodeId, T>()
  if (!signal.aborted) {
    const stopForgetting = onRetire((nodes) => {
      for (const id of nodes.keys()) entries.delete(id)
    })
    signal.addEventListener(
      'abort',
      () => {
        stopForgetting()
        entries.clear()
      },
      { once: true }
    )
  }

  return {
    get: entries.get.bind(entries),
    set(nodeId, value) {
      if (signal.aborted || !isKnownId(nodeId)) return false
      entries.set(nodeId, value)
      return true
    },
    has: entries.has.bind(entries),
    delete: entries.delete.bind(entries)
  }
}
