import type { LGraph } from '@comfyorg/litegraph/litegraph'

import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'
import type { ComfyApp } from '@/types/comfy'

export function presentRootGraph(
  app: Pick<ComfyApp, 'activateRootGraph'>,
  graph: LGraph,
): void {
  useSubgraphNavigationStore().suppressRootGraphHash(graph)
  app.activateRootGraph(graph)
}
