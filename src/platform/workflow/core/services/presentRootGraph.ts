import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'
import type { ComfyApp } from '@/types/comfy'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'

/** Stop `graph`'s asset verification, dropping its warnings unless `skipAssetScans` keeps them, then show it on the canvas when `clean`. */
export function presentRootGraph(
  app: Pick<ComfyApp, 'activateRootGraph'>,
  graph: LGraph,
  { clean, skipAssetScans }: { clean: boolean; skipAssetScans: boolean }
): void {
  const rootGraphId = toRootGraphId(graph.id)
  if (skipAssetScans) {
    useMissingModelStore().abortVerification(rootGraphId)
    useMissingMediaStore().abortVerification(rootGraphId)
  } else {
    useMissingModelStore().clearMissingModels(rootGraphId)
    useMissingMediaStore().clearMissingMedia(rootGraphId)
  }
  if (!clean) return
  useSubgraphNavigationStore().suppressRootGraphHash(graph)
  app.activateRootGraph(graph)
}
