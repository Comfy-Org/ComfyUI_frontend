import type { ShallowRef } from 'vue'
import { shallowRef } from 'vue'

import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { graphNodeEvents } from '@/lib/litegraph/src/graphNodeEvents'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'

const attachments = new WeakMap<LGraph, Map<NodeId, ShallowRef<number>>>()

graphNodeEvents.addEventListener('node:attached', ({ detail: { node } }) => {
  const attached = node.graph && attachments.get(node.graph)?.get(node.id)
  if (attached) attached.value++
})

function attachmentsAt(graph: LGraph, id: NodeId): ShallowRef<number> {
  let byId = attachments.get(graph)
  if (!byId) attachments.set(graph, (byId = new Map()))
  let attached = byId.get(id)
  if (!attached) byId.set(id, (attached = shallowRef(0)))
  return attached
}

/**
 * Re-runs the current computed or effect on any attach under `node`'s id in
 * its graph (replacement, re-add, or a load, before it configures the node).
 */
export function trackReplacement(node: LGraphNode | null | undefined): void {
  if (node?.graph) void attachmentsAt(node.graph, node.id).value
}
