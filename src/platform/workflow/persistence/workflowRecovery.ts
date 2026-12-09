import { isEqual } from 'es-toolkit'

import { reportError } from '@comfyorg/telemetry/reportError'
import { useSettingStore } from '@/platform/settings/settingStore'
import {
  ComfyWorkflow,
  useWorkflowStore
} from '@/platform/workflow/management/stores/workflowStore'
import { isUnrecoveredDraftPath } from '@/platform/workspace/projects/projectSwitchState'
import {
  getProjectWorkflowMeta,
  projectWorkflowDraftKey
} from '@/platform/workspace/projects/projectWorkflowRegistry'
import { useApp } from '@/scripts/appInstance'
import { getPathDetails } from '@/utils/formatUtil'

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
    if (
      workflowStore.modifiedWorkflows.some((workflow) =>
        Boolean(getProjectWorkflowMeta(workflow.instanceId))
      )
    ) {
      return false
    }

    const snapshots = workflowStore.modifiedWorkflows.map((workflow) => {
      const graph =
        workflow.path === active.path && !active.changeTracker.hasPreview
          ? useApp().rootGraph.serialize()
          : workflow.activeState
      return { workflow, data: graph ? JSON.stringify(graph) : null }
    })
    const activeDraftKey = projectWorkflowDraftKey(active)
    const scope = draftStore.getScope()
    if (
      isUnrecoveredDraftPath(scope, active.path) ||
      isUnrecoveredDraftPath(scope, activeDraftKey)
    ) {
      return false
    }
    const current = snapshots.find(
      ({ workflow }) => workflow.path === active.path
    )
    if (
      current?.data &&
      !draftStore.saveDraft(
        activeDraftKey,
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
      const draft = draftStore.getDraft(projectWorkflowDraftKey(workflow), {
        fresh: true
      })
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

function pickUnconflictedDraftName(
  baseName: string,
  isOccupied: (path: string) => boolean
): string {
  const fullBase = ComfyWorkflow.basePath + baseName
  if (!isOccupied(fullBase)) return baseName
  const { filename, suffix } = getPathDetails(fullBase)
  for (let counter = 2; ; counter++) {
    const candidateName = `${filename} (${counter}).${suffix}`
    if (!isOccupied(ComfyWorkflow.basePath + candidateName)) {
      return candidateName
    }
  }
}

function restoreRemappedTemporaryDraft(
  path: string,
  draft: { name: string; updatedAt: number },
  workflowData: Parameters<
    ReturnType<typeof useWorkflowStore>['createTemporary']
  >[1]
): string | null {
  const workflowStore = useWorkflowStore()
  const draftStore = useWorkflowDraftStoreV2()
  const targetName = pickUnconflictedDraftName(
    draft.name,
    (candidate) =>
      workflowStore.getWorkflowByPath(candidate) !== null ||
      (candidate !== path && draftStore.hasDraft(candidate))
  )
  const restored = workflowStore.createTemporary(targetName, workflowData)
  if (restored.path === path) {
    restored.lastModified = draft.updatedAt
    return restored.path
  }
  if (draftStore.tryMoveDraft(path, restored.path, restored.key)) {
    restored.lastModified = draft.updatedAt
    return restored.path
  }
  if (!workflowStore.isOpen(restored)) {
    void workflowStore.closeWorkflow(restored, { keepDraft: true })
  }
  return null
}

type RestoreDraftOutcome =
  | { status: 'skipped' }
  | { status: 'restored'; path: string }
  | { status: 'failed' }

function restoreSingleTemporaryDraft(
  path: string,
  skipExistingPath?: string
): RestoreDraftOutcome {
  const workflowStore = useWorkflowStore()
  const draftStore = useWorkflowDraftStoreV2()
  const existing = workflowStore.getWorkflowByPath(path)
  if (existing && existing.path !== skipExistingPath) {
    return { status: 'skipped' }
  }
  const draft = draftStore.getDraft(path)
  if (!draft?.isTemporary) return { status: 'skipped' }
  try {
    const workflowData = JSON.parse(draft.data)
    if (skipExistingPath) {
      const restoredPath = restoreRemappedTemporaryDraft(
        path,
        draft,
        workflowData
      )
      return restoredPath
        ? { status: 'restored', path: restoredPath }
        : { status: 'failed' }
    }
    const restored = workflowStore.createTemporary(draft.name, workflowData)
    if (restored.path === path) {
      restored.lastModified = draft.updatedAt
    }
    return { status: 'restored', path: restored.path }
  } catch (err) {
    console.warn('Failed to parse workflow draft, creating with default', err)
    draftStore.removeDraft(path)
    return {
      status: 'restored',
      path: workflowStore.createTemporary(draft.name).path
    }
  }
}

/** Recovers temporary workflows from their stored drafts and returns remapped and failed paths. */
export function restoreTemporaryWorkflowsFromDrafts(
  paths: readonly string[],
  options: { skipExistingPath?: string } = {}
): { restoredPaths: Map<string, string>; failedPaths: Set<string> } {
  const restoredPaths = new Map<string, string>()
  const failedPaths = new Set<string>()
  const orderedPaths = options.skipExistingPath
    ? [
        ...paths.filter((path) => path !== options.skipExistingPath),
        ...paths.filter((path) => path === options.skipExistingPath)
      ]
    : paths

  for (const path of orderedPaths) {
    const outcome = restoreSingleTemporaryDraft(path, options.skipExistingPath)
    if (outcome.status === 'restored') {
      restoredPaths.set(path, outcome.path)
    } else if (outcome.status === 'failed') {
      failedPaths.add(path)
    }
  }

  return { restoredPaths, failedPaths }
}
