import { toRaw } from 'vue'

/** True once the tab's own graph, not one still shown from a previous tab, has nodes. */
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
