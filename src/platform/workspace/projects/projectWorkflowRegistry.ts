import type { WorkflowResponse } from '@comfyorg/ingest-types'
import { shallowReactive } from 'vue'

export interface ProjectWorkflowMeta {
  id: string
  projectId: string
  delete_restorable?: boolean
  latestVersion: number
  loadedVersion?: number
  versionId?: string
}

const WORKFLOWS_BASE_PATH = 'workflows/'

const metaByInstanceId = shallowReactive(new Map<string, ProjectWorkflowMeta>())
const deleteRestorableRevisionByInstanceId = new Map<string, number>()

export function getProjectWorkflowMeta(
  instanceId: string,
): ProjectWorkflowMeta | undefined {
  return metaByInstanceId.get(instanceId)
}

export function setProjectWorkflowMeta(
  instanceId: string,
  meta: ProjectWorkflowMeta,
): void {
  metaByInstanceId.set(instanceId, meta)
}

/** The cloud workflow and loaded version ids a run of this workflow is queued from. */
export function projectWorkflowRunIds(
  workflow: { instanceId: string } | null,
): { workflowId: string; workflowVersionId?: string } | undefined {
  const meta = workflow ? metaByInstanceId.get(workflow.instanceId) : undefined
  return meta && { workflowId: meta.id, workflowVersionId: meta.versionId }
}

export function getDeleteRestorableRevision(instanceId: string): number {
  return deleteRestorableRevisionByInstanceId.get(instanceId) ?? 0
}

export function bumpDeleteRestorableRevision(instanceId: string): void {
  deleteRestorableRevisionByInstanceId.set(
    instanceId,
    getDeleteRestorableRevision(instanceId) + 1,
  )
}

export function deleteProjectWorkflowMeta(instanceId: string): void {
  metaByInstanceId.delete(instanceId)
  deleteRestorableRevisionByInstanceId.delete(instanceId)
}

export function clearProjectWorkflowMeta(): void {
  metaByInstanceId.clear()
  deleteRestorableRevisionByInstanceId.clear()
}

export function projectWorkflowDraftKey(workflow: {
  instanceId: string
  path: string
}): string {
  const meta = metaByInstanceId.get(workflow.instanceId)
  return meta ? `projects/${meta.projectId}/${meta.id}` : workflow.path
}

export function parseWorkflowTimestamp(iso: string): number {
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? Date.now() : ms
}

export function projectWorkflowPath(
  row: Pick<WorkflowResponse, 'id' | 'name' | 'default_view'>,
): string {
  const rawName = (row.name?.trim() || row.id).replace(/^\/+/, '')
  if (rawName.endsWith('.json')) {
    return `${WORKFLOWS_BASE_PATH}${rawName}`
  }
  if (row.default_view === 'app' && !rawName.endsWith('.app')) {
    return `${WORKFLOWS_BASE_PATH}${rawName}.app.json`
  }
  return `${WORKFLOWS_BASE_PATH}${rawName}.json`
}

export function projectWorkflowNameFromPath(path: string): string {
  const key = path.startsWith(WORKFLOWS_BASE_PATH)
    ? path.slice(WORKFLOWS_BASE_PATH.length)
    : path
  return key.endsWith('.json') ? key.slice(0, -'.json'.length) : key
}
