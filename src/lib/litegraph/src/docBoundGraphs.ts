export type DocBoundRootGraphProbe = () => string | null

const probes = new Set<DocBoundRootGraphProbe>()

export function registerDocBoundRootGraphProbe(
  probe: DocBoundRootGraphProbe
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
