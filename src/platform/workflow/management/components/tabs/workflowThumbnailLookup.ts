import { inject } from 'vue'
import type { InjectionKey } from 'vue'

type WorkflowThumbnailLookup = (workflowKey: string) => string | undefined

/** Provides the hover-preview image URL for a workflow tab, keyed by workflow key. */
export const WorkflowThumbnailLookupKey: InjectionKey<WorkflowThumbnailLookup> =
  Symbol('workflowThumbnailLookup')

const NO_THUMBNAIL: WorkflowThumbnailLookup = () => undefined

export function useWorkflowThumbnailLookup(): WorkflowThumbnailLookup {
  return inject(WorkflowThumbnailLookupKey, NO_THUMBNAIL)
}
