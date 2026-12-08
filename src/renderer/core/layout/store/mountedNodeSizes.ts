import type { ResizeBoxOptions } from '@comfyorg/graph-model/arrange/cornerResize'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { Size2D } from '@comfyorg/shared-frontend-utils/geometry'
import { ref } from 'vue'

const revision = ref(0)

export function mountedNodeSizeRevision() {
  return revision.value
}

const views = new WeakMap<
  object,
  Map<string | null, Map<NodeId, MountedNodeSize>>
>()

interface MountedGraph {
  readonly rootGraph: object
  readonly isRootGraph: boolean
  readonly id: string
}

export function mountedGraphScope(graph: MountedGraph): string | null {
  return graph.isRootGraph ? null : graph.id
}

export interface NodeResizeContract {
  minAt: ResizeBoxOptions['minAt']
  requestedSize: (drawn: Size2D) => Size2D
}

interface MountedNodeSize {
  size?: Size2D
  collapsed?: boolean
  resize: () => NodeResizeContract | undefined
  retire: () => void
}

function mountedView(graph: MountedGraph, id: NodeId) {
  return views.get(graph.rootGraph)?.get(mountedGraphScope(graph))?.get(id)
}

export function readMountedNodeSize(
  graph: MountedGraph,
  id: NodeId,
  { collapsed }: { collapsed: boolean }
) {
  const view = mountedView(graph, id)
  return view?.collapsed === collapsed ? view.size : undefined
}

export function readMountedNodeResize(graph: MountedGraph, id: NodeId) {
  return mountedView(graph, id)?.resize()
}

export function bindMountedNodeSize(
  graph: MountedGraph,
  id: NodeId,
  retire: () => void,
  resize: MountedNodeSize['resize'] = () => undefined
) {
  const { rootGraph } = graph
  const scope = mountedGraphScope(graph)
  let graphs = views.get(rootGraph)
  if (!graphs) views.set(rootGraph, (graphs = new Map()))
  let nodes = graphs.get(scope)
  if (!nodes) graphs.set(scope, (nodes = new Map()))
  const view: MountedNodeSize = { retire, resize }
  nodes.set(id, view)
  return {
    report(size: Size2D, collapsed: boolean) {
      if (nodes.get(id) !== view) return false
      if (
        view.collapsed === collapsed &&
        view.size?.width === size.width &&
        view.size.height === size.height
      )
        return false
      view.collapsed = collapsed
      view.size = size
      revision.value++
      return true
    },
    dispose() {
      if (nodes.get(id) !== view) return
      nodes.delete(id)
      if (view.size) revision.value++
      if (nodes.size === 0) graphs.delete(scope)
    }
  }
}

export function retireMountedNodeSize(graph: MountedGraph, id: NodeId) {
  const nodes = views.get(graph.rootGraph)?.get(mountedGraphScope(graph))
  const view = nodes?.get(id)
  if (view && nodes?.delete(id)) {
    if (view.size) revision.value++
    view.retire()
  }
}

export function retireMountedGraphSizes(graph: MountedGraph) {
  const graphs = views.get(graph.rootGraph)
  if (!graphs) return
  const scope = mountedGraphScope(graph)
  const groups = graph.isRootGraph ? [...graphs.values()] : [graphs.get(scope)]
  if (graph.isRootGraph) views.delete(graph.rootGraph)
  else graphs.delete(scope)
  for (const nodes of groups) {
    if (!nodes) continue
    if (nodes.size) revision.value++
    for (const view of nodes.values()) view.retire()
    nodes.clear()
  }
}
