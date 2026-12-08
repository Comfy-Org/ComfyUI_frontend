import { toNodeId } from '@comfyorg/graph-model/nodeId'

import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'

import type { NodeId } from './types'

interface NodeIdentity {
  readonly scope: string
  readonly localId: LGraphNode['id']
  readonly id: NodeId
}

const idsByGraph = new WeakMap<LGraph, WeakMap<LGraphNode, NodeIdentity>>()
let nextGeneration = 0

export function peekExtensionNodeId(
  graph: LGraph,
  node: LGraphNode
): NodeId | undefined {
  const existing = idsByGraph.get(graph)?.get(node)
  if (existing?.scope === graph.id && existing.localId === node.id) {
    return existing.id
  }
  return undefined
}

export function getExtensionNodeId(graph: LGraph, node: LGraphNode): NodeId {
  let ids = idsByGraph.get(graph)
  if (!ids) {
    const graphIds = new WeakMap<LGraphNode, NodeIdentity>()
    graph.events.addEventListener('node:before-removed', ({ detail }) => {
      graphIds.delete(detail.node)
    })
    idsByGraph.set(graph, graphIds)
    ids = graphIds
  }
  const existing = ids.get(node)
  if (existing?.scope === graph.id && existing.localId === node.id) {
    return existing.id
  }

  const id = `${graph.id}/${++nextGeneration}/${node.id}` as NodeId
  ids.set(node, { scope: graph.id, localId: node.id, id })
  return id
}

export function resolveExtensionNode(
  root: LGraph,
  id: NodeId
): { graph: LGraph; node: LGraphNode } | undefined {
  const scopeEnd = id.indexOf('/')
  const generationEnd = id.indexOf('/', scopeEnd + 1)
  if (scopeEnd < 0 || generationEnd < 0) return undefined

  const scope = id.slice(0, scopeEnd)
  const graph = scope === root.id ? root : root.subgraphs.get(scope)
  const node = graph?.getNodeById(toNodeId(id.slice(generationEnd + 1)))
  if (graph && node && idsByGraph.get(graph)?.get(node)?.id === id) {
    return { graph, node }
  }
  return undefined
}
