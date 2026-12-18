import type { LGraph } from '@/lib/litegraph/src/LGraph'

import type { GraphScopeFor } from './graphScopeHandle'
import type { NodeHandles } from './nodeHandle'
import { checkedNodeQuery, graphsIn } from './nodeQuery'
import type { GraphHandle, NodeHandleQuery } from './types'

type GraphHandleReads =
  | 'id'
  | 'node'
  | 'nodes'
  | 'queryNodes'
  | 'root'
  | 'subgraphs'

export type GraphHandleMembers = Omit<GraphHandle, GraphHandleReads>

export function createGraphHandle(
  nodes: NodeHandles,
  graphScopeFor: GraphScopeFor,
  getVisibleGraph: () => LGraph | null,
  members: (visible: () => LGraph | undefined) => GraphHandleMembers
): GraphHandle {
  const visible = () => getVisibleGraph() ?? undefined

  const reads = {
    get id() {
      return visible()?.id
    },

    node: (id: string) => nodes.find(visible(), id),
    nodes: () => nodes.list(graphsIn('visible', visible())),
    queryNodes(query: NodeHandleQuery = {}) {
      const { scope, selects } = checkedNodeQuery(query)
      return nodes.list(graphsIn(scope, visible()), selects)
    },

    root() {
      const root = visible()?.rootGraph
      return root && graphScopeFor(root)
    },
    subgraphs() {
      const definitions = visible()?.rootGraph.subgraphs.values() ?? []
      return Object.freeze(Array.from(definitions, graphScopeFor))
    }
  }
  return Object.freeze(Object.assign(reads, members(visible)))
}
