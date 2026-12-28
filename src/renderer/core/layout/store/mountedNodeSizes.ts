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

interface MountWaiter {
  ids: readonly NodeId[]
  notify: () => void
}

const waiters = new WeakMap<object, Map<string | null, Set<MountWaiter>>>()

function notifyMounted(graph: MountedGraph) {
  const scope = mountedGraphScope(graph)
  const waiting = waiters.get(graph.rootGraph)?.get(scope)
  if (!waiting) return
  const mounted = views.get(graph.rootGraph)?.get(scope)
  for (const waiter of waiting) {
    if (!waiter.ids.every((id) => mounted?.get(id)?.size)) continue
    waiting.delete(waiter)
    waiter.notify()
  }
}

/**
 * Runs `notify` once, when every node has reported the size it mounted at.
 * Never runs if one of them is removed first.
 */
export function onceNodeSizesMounted(
  graph: MountedGraph,
  ids: readonly NodeId[],
  notify: () => void,
) {
  const scope = mountedGraphScope(graph)
  let scopes = waiters.get(graph.rootGraph)
  if (!scopes) waiters.set(graph.rootGraph, (scopes = new Map()))
  let waiting = scopes.get(scope)
  if (!waiting) scopes.set(scope, (waiting = new Set()))
  waiting.add({ ids, notify })
  notifyMounted(graph)
}

function forgetWaitersFor(graph: MountedGraph, id: NodeId) {
  const waiting = waiters.get(graph.rootGraph)?.get(mountedGraphScope(graph))
  if (!waiting) return
  for (const waiter of waiting) {
    if (waiter.ids.includes(id)) waiting.delete(waiter)
  }
}

export function readMountedNodeSize(
  graph: MountedGraph,
  id: NodeId,
  { collapsed }: { collapsed: boolean },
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
  resize: MountedNodeSize['resize'] = () => undefined,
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
      notifyMounted(graph)
      return true
    },
    dispose() {
      if (nodes.get(id) !== view) return
      nodes.delete(id)
      if (view.size) revision.value++
      if (nodes.size === 0) graphs.delete(scope)
    },
  }
}

export function retireMountedNodeSize(graph: MountedGraph, id: NodeId) {
  forgetWaitersFor(graph, id)
  const nodes = views.get(graph.rootGraph)?.get(mountedGraphScope(graph))
  const view = nodes?.get(id)
  if (view && nodes?.delete(id)) {
    if (view.size) revision.value++
    view.retire()
  }
}

export function retireMountedGraphSizes(graph: MountedGraph) {
  const scope = mountedGraphScope(graph)
  if (graph.isRootGraph) waiters.delete(graph.rootGraph)
  else waiters.get(graph.rootGraph)?.delete(scope)
  const graphs = views.get(graph.rootGraph)
  if (!graphs) return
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
