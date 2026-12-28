import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { getProjectWorkflowMeta } from '@/platform/workspace/projects/projectWorkflowRegistry'

/** Saved file path to report for lineage, or undefined when the tab has none to report. */
export function lineageWorkflowPath(
  workflow: ComfyWorkflow | undefined,
): string | undefined {
  if (!workflow?.isPersisted) return undefined
  if (getProjectWorkflowMeta(workflow.instanceId)) return undefined
  return workflow.path
}
