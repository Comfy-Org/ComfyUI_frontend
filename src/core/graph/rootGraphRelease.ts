import { createEventHook } from '@vueuse/core'

import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'

const rootGraphReleased = createEventHook<RootGraphId>()

export function onRootGraphReleased(
  listener: (rootGraphId: RootGraphId) => void,
): () => void {
  return rootGraphReleased.on(listener).off
}

export function releaseRootGraph(rootGraphId: RootGraphId): void {
  void rootGraphReleased.trigger(rootGraphId)
}
