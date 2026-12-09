import { isEqual } from 'es-toolkit'

import { reportError } from '@comfyorg/telemetry/reportError'
import { useSettingStore } from '@/platform/settings/settingStore'
import {
  ComfyWorkflow,
  useWorkflowStore
} from '@/platform/workflow/management/stores/workflowStore'
import { useApp } from '@/scripts/appInstance'

import { isStorageAvailable, readOpenPaths } from './base/storageIO'
import { getWorkflowPersistenceScope } from './base/storageKeys'
import { useWorkflowTabState } from './composables/useWorkflowTabState'
import { useWorkflowDraftStoreV2 } from './stores/workflowDraftStoreV2'

export function checkpointWorkflowRecovery(): boolean {
  if (!useSettingStore().get('Comfy.Workflow.Persist') || !isStorageAvailable())
    return false

  const workflowStore = useWorkflowStore()
  const active = workflowStore.activeWorkflow
  if (!active) return false

  const paths = workflowStore.openWorkflows
    .map((workflow) => workflow.path)
    .filter((path) => path.startsWith(ComfyWorkflow.basePath))
  const activeIndex = paths.indexOf(active.path)
  if (
    activeIndex < 0 ||
    workflowStore.modifiedWorkflows.some(
      (workflow) => !paths.includes(workflow.path)
    )
  )
    return false

  const draftStore = useWorkflowDraftStoreV2()
  const tabState = useWorkflowTabState()

  try {
    const snapshots = workflowStore.modifiedWorkflows.map((workflow) => {
      const graph =
        workflow.path === active.path && !active.changeTracker.hasPreview
          ? useApp().rootGraph.serialize()
          : workflow.activeState
      return { workflow, data: graph ? JSON.stringify(graph) : null }
    })
    const current = snapshots.find(
      ({ workflow }) => workflow.path === active.path
    )
    if (
      current?.data &&
      !draftStore.saveDraft(
        active.path,
        current.data,
        {
          name: active.key,
          isTemporary: active.isTemporary
        },
        { evict: false, minUpdatedAt: active.lastModified }
      )
    )
      return false

    tabState.setOpenPaths(paths, activeIndex)
    const expected = { paths, activeIndex }
    if (
      !isEqual(tabState.getOpenPaths(), expected) ||
      !isEqual(readOpenPaths(null, getWorkflowPersistenceScope()), {
        workspaceId: getWorkflowPersistenceScope(),
        ...expected
      })
    )
      return false

    return snapshots.every(({ workflow, data }) => {
      const draft = draftStore.getDraft(workflow.path, { fresh: true })
      return (
        data !== null &&
        draft?.data === data &&
        draft.name === workflow.key &&
        draft.isTemporary === workflow.isTemporary &&
        draft.updatedAt >= workflow.lastModified
      )
    })
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'error_persisting_workflow_recovery'
    })
    return false
  }
}

/** Recovers temporary workflows from their stored drafts and returns any remapped paths. */
export function restoreTemporaryWorkflowsFromDrafts(
  paths: readonly string[],
  options: { skipExistingPath?: string } = {}
): Map<string, string> {
  const workflowStore = useWorkflowStore()
  const draftStore = useWorkflowDraftStoreV2()
  const restoredPaths = new Map<string, string>()

  const orderedPaths = options.skipExistingPath
    ? [
        ...paths.filter((path) => path !== options.skipExistingPath),
        ...paths.filter((path) => path === options.skipExistingPath)
      ]
    : paths

  for (const path of orderedPaths) {
    const existing = workflowStore.getWorkflowByPath(path)
    if (existing && existing.path !== options.skipExistingPath) continue
    const draft = draftStore.getDraft(path)
    if (!draft?.isTemporary) continue
    try {
      const workflowData = JSON.parse(draft.data)
      const restored = workflowStore.createTemporary(draft.name, workflowData)
      if (restored.path === path) {
        restored.lastModified = draft.updatedAt
      } else if (options.skipExistingPath) {
        draftStore.moveDraft(path, restored.path, restored.key)
        restored.lastModified = draft.updatedAt
      }
      restoredPaths.set(path, restored.path)
    } catch (err) {
      console.warn('Failed to parse workflow draft, creating with default', err)
      draftStore.removeDraft(path)
      const restored = workflowStore.createTemporary(draft.name)
      restoredPaths.set(path, restored.path)
    }
  }

  return restoredPaths
}
