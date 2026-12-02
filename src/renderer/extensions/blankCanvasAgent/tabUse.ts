import { toRaw } from 'vue'

/** True once a tab's own graph has nodes; ignores the moment a tab switch still shows the previous graph. */
export function isTabInUse({
  tabGraph,
  canvasGraph,
  nodeCount
}: {
  tabGraph: object | null
  canvasGraph: object
  nodeCount: number
}): boolean {
  return (
    nodeCount > 0 && tabGraph !== null && toRaw(tabGraph) === toRaw(canvasGraph)
  )
}
