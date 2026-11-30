import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'

import { invalidArgument } from '@/platform/nodeApi/shared/invalidArgument'

/** Refuses a slot edit on a subgraph node. */
export function assertNotSubgraphNode(member: string, node: LGraphNode): void {
  if (node.isSubgraphNode()) {
    throw invalidArgument(
      member,
      'a node that is not a subgraph node',
      node.type
    )
  }
}

/** Refuses turning widget saving off on a node whose type says its widget values are the user's content. */
export function assertWidgetSavingKept(member: string, node: LGraphNode): void {
  if (node.constructor.widgetsHoldUserContent === true) {
    throw invalidArgument(
      member,
      'a node whose widget values are not the user’s content, to stop saving them',
      node.type
    )
  }
}
