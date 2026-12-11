import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'

type RootGraphReleaseListener = (rootGraphId: RootGraphId) => void

const listeners = new Set<RootGraphReleaseListener>()

/** Subscribes to the disposal of live root graphs; returns the unsubscribe. */
export function onRootGraphReleased(
  listener: RootGraphReleaseListener
): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Announces that the root graph identified by `rootGraphId` is being disposed. */
export function releaseRootGraph(rootGraphId: RootGraphId): void {
  for (const listener of listeners) listener(rootGraphId)
}
