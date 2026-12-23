import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'

type NodeEmphasisQuery = (node: LGraphNode) => boolean

let emphasisQuery: NodeEmphasisQuery | undefined
let emphasisQueryRegistration: symbol | undefined

export function isDrawnEmphasized(node: LGraphNode): boolean {
  return emphasisQuery ? emphasisQuery(node) : node.selected
}

export function registerNodeEmphasisQuery(
  query: NodeEmphasisQuery,
): () => void {
  if (emphasisQuery && emphasisQuery !== query) {
    console.error('A node emphasis query is already registered')
    return () => {}
  }

  const registration = Symbol()
  emphasisQuery = query
  emphasisQueryRegistration = registration

  return () => {
    if (emphasisQueryRegistration !== registration) return
    emphasisQuery = undefined
    emphasisQueryRegistration = undefined
  }
}
