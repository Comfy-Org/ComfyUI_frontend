import { zeroUuid } from '@comfyorg/graph-model/uuid'
import { addBreadcrumb } from '@sentry/vue'

import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { useEntityIdStore } from '@/stores/entityIdStore'
import { useGraphMetadataStore } from '@/stores/graphMetadataStore'

/** Who held the saved root id when a load had to move to a fresh one. */
export type RootGraphIdHolder = 'other_workflow' | 'canvas_root' | 'unowned'

interface RootGraphIdRefusal {
  requestedId: unknown
  graph: LGraph
  workflowGraphs: readonly (LGraph | null | undefined)[]
  canvasRoot: LGraph | undefined
  reload: boolean
}

/** Leaves a Sentry breadcrumb naming who held the saved root id a load could not keep. */
export function recordRootGraphIdRefusal({
  requestedId,
  graph,
  workflowGraphs,
  canvasRoot,
  reload,
}: RootGraphIdRefusal): RootGraphIdHolder | undefined {
  if (
    typeof requestedId !== 'string' ||
    requestedId === '' ||
    requestedId === zeroUuid ||
    requestedId === graph.id
  )
    return

  const heldBy = (candidate: LGraph | null | undefined) =>
    candidate?.id === requestedId
  const holder: RootGraphIdHolder = workflowGraphs.some(heldBy)
    ? 'other_workflow'
    : heldBy(canvasRoot)
      ? 'canvas_root'
      : 'unowned'

  addBreadcrumb({
    category: 'graph',
    level: 'warning',
    message: `Root graph kept id ${graph.id}: ${requestedId} is held (${holder})`,
    data: {
      holder,
      heldInMetadata: useGraphMetadataStore().hasRoot(requestedId),
      heldInEntityIds: useEntityIdStore().has(requestedId),
      reload,
    },
  })
  return holder
}
