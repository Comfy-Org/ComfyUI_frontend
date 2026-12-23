import type { LineageCapture } from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'

import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { projectWorkflowsApi } from '@/platform/workspace/projects/projectWorkflowsApi'

/** The workflow version that ran, never the latest saved one. */
export type WorkflowBadge =
  | { kind: 'version'; version: number }
  | { kind: 'edited'; version: number }
  | { kind: 'unchecked'; version: number }
  | { kind: 'unsaved' }
  | { kind: 'unavailable' }

export interface RanWorkflow {
  name?: string
  badge: WorkflowBadge
}

type Capture = NonNullable<LineageCapture>

const PINNED_BADGES = new Map<
  string | null,
  'version' | 'edited' | 'unchecked'
>([
  ['verified', 'version'],
  ['mismatch', 'edited'],
  ['none', 'unchecked'],
])

function reportUnlessUnreadable(error: unknown) {
  if (error instanceof WorkspaceApiError && error.status === 404) return
  reportError(error, {
    surface: 'assets',
    errorType: 'failure_loading_ran_workflow',
  })
}

async function readName(workflowId: string | null) {
  if (!workflowId) return undefined
  try {
    return (await projectWorkflowsApi.get(workflowId)).name || undefined
  } catch (error) {
    reportUnlessUnreadable(error)
    return undefined
  }
}

async function readBadge({
  pin,
  cloud_workflow_id: workflowId,
  workflow_version_id: versionId,
}: Capture): Promise<WorkflowBadge> {
  if (pin === 'none' && !workflowId) return { kind: 'unsaved' }
  const kind = PINNED_BADGES.get(pin)
  if (!kind || !versionId) return { kind: 'unavailable' }
  try {
    const { version } = await projectWorkflowsApi.getVersion(versionId)
    return { kind, version }
  } catch (error) {
    reportUnlessUnreadable(error)
    return { kind: 'unavailable' }
  }
}

/** Looks up the name and version number the capture only has ids for. */
export async function readRanWorkflow(capture: Capture): Promise<RanWorkflow> {
  const [name, badge] = await Promise.all([
    readName(capture.cloud_workflow_id),
    readBadge(capture),
  ])
  return { name, badge }
}
