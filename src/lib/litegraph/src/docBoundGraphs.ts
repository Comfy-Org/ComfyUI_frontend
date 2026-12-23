import type { NodeIdMintMode } from './idAllocation'

export type DocBoundRootGraphProbe = () => string | null

const probes = new Set<DocBoundRootGraphProbe>()

export function registerDocBoundRootGraphProbe(
  probe: DocBoundRootGraphProbe,
): () => void {
  probes.add(probe)
  return () => probes.delete(probe)
}

export function isRootGraphDocBound(rootGraphId: string): boolean {
  for (const probe of probes) {
    if (probe() === rootGraphId) return true
  }
  return false
}

/** Mint mode for any entity id (nodes, links) created in a graph under `rootGraph`. */
export function idMintModeFor(graph: {
  rootGraph: { id: string }
}): NodeIdMintMode {
  return isRootGraphDocBound(graph.rootGraph.id)
    ? 'crdt-disjoint'
    : 'sequential'
}
