import type { NodeId } from '@comfyorg/graph-model/nodeId'

/** Runs in the page: the node's height with and without the named widgets, leaving its widgets as they were. */
export function nodeHeightsWithoutWidgets({
  nodeId,
  names,
}: {
  nodeId: NodeId
  names: readonly string[]
}): [number, number] {
  const node = window.app!.graph.getNodeById(nodeId)!
  const widgets = [...node.widgets!]
  const withWidgets = node.computeSize()[1]
  node.widgets = widgets.filter((widget) => !names.includes(widget.name))
  const withoutWidgets = node.computeSize()[1]
  node.widgets = widgets
  return [withWidgets, withoutWidgets]
}
