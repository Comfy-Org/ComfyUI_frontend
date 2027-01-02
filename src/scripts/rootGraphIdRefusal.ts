import { addBreadcrumb } from '@sentry/vue'

import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { useEntityIdStore } from '@/stores/entityIdStore'
import { useGraphMetadataStore } from '@/stores/graphMetadataStore'

/** Who held the saved root id when a load had to move to a fresh one. */
export type RootGraphIdHolder = 'other_workflow' | 'canvas_root' | 'unowned'

interface RootGraphIdRefusal {
  /** The root id the loaded payload asked for. */
  requestedId: unknown
  /** The root graph the payload was configured into. */
  graph: LGraph
  /** Every root graph an open workflow currently owns. */
  workflowGraphs: readonly (LGraph | null | undefined)[]
  /** The root graph the canvas showed when the load started. */
  canvasRoot: LGraph | undefined
  /** Whether the load re-configured a graph that already held this workflow. */
  reload: boolean
}

/**
 * Leaves a Sentry breadcrumb when a load could not keep its saved root id
 * because another live root holds it, naming that holder. Later reports of
 * work dropped for the old id (e.g. deferred Agent link edits) then say
 * whether an open duplicate of the workflow or a leaked graph caused it.
 */
export function recordRootGraphIdRefusal({
  requestedId,
  graph,
  workflowGraphs,
  canvasRoot,
  reload,
}: RootGraphIdRefusal): RootGraphIdHolder | undefined {
  if (typeof requestedId !== 'string' || requestedId === graph.id) return

  const heldBy = (candidate: LGraph | null | undefined) =>
    !!candidate && candidate !== graph && candidate.id === requestedId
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
