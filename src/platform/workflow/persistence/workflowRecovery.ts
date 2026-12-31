import { reportError } from '@comfyorg/telemetry/reportError'
import { isEqual } from 'es-toolkit'

import { useSettingStore } from '@/platform/settings/settingStore'
import {
  ComfyWorkflow,
  useWorkflowStore,
} from '@/platform/workflow/management/stores/workflowStore'
import { isUnrecoveredDraftPath } from '@/platform/workspace/projects/projectSwitchState'
import {
  getProjectWorkflowMeta,
  projectWorkflowDraftKey,
} from '@/platform/workspace/projects/projectWorkflowRegistry'
import { useApp } from '@/scripts/appInstance'
import { getPathDetails } from '@/utils/formatUtil'

import {
  isDraftPayloadStoreReady,
  secureUnconfirmedPayloads,
} from './base/draftPayloadStore'
import { isStorageAvailable, readOpenPaths } from './base/storageIO'
import { getWorkflowPersistenceScope } from './base/storageKeys'
import { useWorkflowTabState } from './composables/useWorkflowTabState'
import { useWorkflowDraftStoreV2 } from './stores/workflowDraftStoreV2'

export function checkpointWorkflowRecovery(): boolean {
  if (
    !useSettingStore().get('Comfy.Workflow.Persist') ||
    !isStorageAvailable() ||
    !isDraftPayloadStoreReady()
  )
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
      (workflow) => !paths.includes(workflow.path),
    )
  )
    return false

  const draftStore = useWorkflowDraftStoreV2()
  const tabState = useWorkflowTabState()

  try {
    if (
      workflowStore.modifiedWorkflows.some((workflow) =>
        Boolean(getProjectWorkflowMeta(workflow.instanceId)),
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
    if (isUnrecoveredDraftPath(draftStore.getScope(), activeDraftKey)) {
      return false
    }
    const current = snapshots.find(
      ({ workflow }) => workflow.path === active.path,
    )
    if (
      current?.data &&
      !draftStore.saveDraft(
        activeDraftKey,
        current.data,
        {
          name: active.key,
          isTemporary: active.isTemporary,
        },
        {
          evict: false,
          minUpdatedAt: active.lastModified,
          baseContent: active.originalContent,
        },
      )
    )
      return false
    if (!secureUnconfirmedPayloads()) return false

    const preservedDraftKeys = preservePendingDraftKeys(
      paths,
      tabState.getOpenPathDraftKeys(),
    )
    tabState.setOpenPaths(paths, activeIndex, preservedDraftKeys)
    const expected = { paths, activeIndex }
    if (
      !isEqual(tabState.getOpenPaths(), expected) ||
      !isEqual(readOpenPaths(null, getWorkflowPersistenceScope()), {
        workspaceId: getWorkflowPersistenceScope(),
        ...expected,
        ...(preservedDraftKeys ? { draftKeys: preservedDraftKeys } : {}),
      })
    )
      return false

    return snapshots.every(({ workflow, data }) => {
      const draft = draftStore.getDraft(projectWorkflowDraftKey(workflow), {
        fresh: true,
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
      errorType: 'error_persisting_workflow_recovery',
    })
    return false
  }
}

function pickUnconflictedDraftName(
  baseName: string,
  isOccupied: (path: string) => boolean,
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
  >[1],
): string | null {
  const workflowStore = useWorkflowStore()
  const draftStore = useWorkflowDraftStoreV2()
  const scope = draftStore.getScope()
  const targetName = pickUnconflictedDraftName(
    draft.name,
    (candidate) =>
      workflowStore.getWorkflowByPath(candidate) !== null ||
      (candidate !== path &&
        (draftStore.hasDraft(candidate) ||
          isUnrecoveredDraftPath(scope, candidate))),
  )
  const restored = workflowStore.createTemporary(targetName, workflowData, {
    allowProtectedPath: path,
  })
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
  skipExistingPath?: string,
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
        workflowData,
      )
      return restoredPath
        ? { status: 'restored', path: restoredPath }
        : { status: 'failed' }
    }
    const restored = workflowStore.createTemporary(draft.name, workflowData, {
      allowProtectedPath: path,
    })
    if (restored.path === path) {
      restored.lastModified = draft.updatedAt
    }
    return { status: 'restored', path: restored.path }
  } catch (err) {
    console.warn('Failed to parse workflow draft, creating with default', err)
    draftStore.removeDraft(path)
    return {
      status: 'restored',
      path: workflowStore.createTemporary(draft.name).path,
    }
  }
}

/** Recovers temporary workflows from their stored drafts and returns remapped and failed paths. */
export function restoreTemporaryWorkflowsFromDrafts(
  paths: readonly string[],
  options: { skipExistingPath?: string } = {},
): { restoredPaths: Map<string, string>; failedPaths: Set<string> } {
  const restoredPaths = new Map<string, string>()
  const failedPaths = new Set<string>()
  const orderedPaths = options.skipExistingPath
    ? [
        ...paths.filter((path) => path !== options.skipExistingPath),
        ...paths.filter((path) => path === options.skipExistingPath),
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

export interface RememberedTabStrip {
  paths: string[]
  activePath?: string
  draftKeys?: Record<string, string>
}

function resolveEntryDraftKey(
  originalPath: string,
  resolvedPath: string,
  targetDraftKeys: Record<string, string> | undefined,
  restoredPaths: ReadonlyMap<string, string>,
  failedPaths: ReadonlySet<string>,
  holdingPath?: string,
): string {
  if (failedPaths.has(originalPath)) return originalPath
  if (restoredPaths.has(originalPath)) return resolvedPath
  const remembered = targetDraftKeys?.[originalPath]
  if (remembered) return remembered
  if (resolvedPath !== holdingPath) {
    const workflow = useWorkflowStore().getWorkflowByPath(resolvedPath)
    if (workflow) return projectWorkflowDraftKey(workflow)
  }
  return resolvedPath
}

function isEntryRecovered(
  originalPath: string,
  resolvedPath: string,
  rememberedDraftKey: string | undefined,
  restoredPaths: ReadonlyMap<string, string>,
  failedPaths: ReadonlySet<string>,
  holdingPath?: string,
): boolean {
  if (failedPaths.has(originalPath) || resolvedPath === holdingPath) {
    return false
  }
  const occupant = useWorkflowStore().getWorkflowByPath(resolvedPath)
  if (!occupant) return false
  if (restoredPaths.has(originalPath) || rememberedDraftKey === undefined) {
    return true
  }
  return projectWorkflowDraftKey(occupant) === rememberedDraftKey
}

function isUnrecoveredEntry(
  originalPath: string,
  resolvedPath: string,
  draftKey: string,
  rememberedDraftKey: string | undefined,
  restoredPaths: ReadonlyMap<string, string>,
  failedPaths: ReadonlySet<string>,
  holdingPath?: string,
): boolean {
  if (failedPaths.has(originalPath)) return true
  if (
    isEntryRecovered(
      originalPath,
      resolvedPath,
      rememberedDraftKey,
      restoredPaths,
      failedPaths,
      holdingPath,
    )
  ) {
    return false
  }
  return useWorkflowDraftStoreV2().getDraft(draftKey) !== null
}

/** Returns remembered draftKeys paths that are not in paths and still have a stored draft. */
export function pendingOrphanPaths(
  paths: readonly string[],
  draftKeys: Record<string, string> | undefined,
): string[] {
  if (!draftKeys) return []
  const draftStore = useWorkflowDraftStoreV2()
  const orphans: string[] = []
  for (const [originalPath, draftKey] of Object.entries(draftKeys)) {
    if (paths.includes(originalPath)) continue
    if (draftStore.getDraft(draftKey) === null) continue
    orphans.push(originalPath)
  }
  return orphans
}

function collectOrphanRememberedDraftKeys(
  paths: readonly string[],
  draftKeys: Record<string, string> | undefined,
  remappedDraftKeys: Record<string, string>,
  failedDraftKeys: Set<string>,
  deferredDraftKeys: Set<string>,
): void {
  if (!draftKeys) return
  const draftStore = useWorkflowDraftStoreV2()
  for (const [originalPath, draftKey] of Object.entries(draftKeys)) {
    if (paths.includes(originalPath)) continue
    if (draftStore.getDraft(draftKey) === null) continue
    if (!remappedDraftKeys[originalPath]) {
      remappedDraftKeys[originalPath] = draftKey
    }
    failedDraftKeys.add(draftKey)
    deferredDraftKeys.add(draftKey)
  }
}

/** Reconciles remembered draft keys against recovered workflows and reports unrecovered keys. */
export function reconcileRememberedDraftKeys(
  { paths, activePath, draftKeys }: RememberedTabStrip,
  restoredPaths: ReadonlyMap<string, string>,
  failedPaths: ReadonlySet<string>,
  holdingPath?: string,
): {
  remappedStrip: RememberedTabStrip
  failedDraftKeys: Set<string>
  deferredDraftKeys: Set<string>
  recoveredDraftKeys: Set<string>
} {
  const resolvePath = (path: string) => restoredPaths.get(path) ?? path
  const remappedPaths: string[] = []
  const remappedDraftKeys: Record<string, string> = {}
  const failedDraftKeys = new Set<string>()
  const deferredDraftKeys = new Set<string>()
  const recoveredDraftKeys = new Set<string>()
  for (const originalPath of paths) {
    const resolvedPath = resolvePath(originalPath)
    remappedPaths.push(resolvedPath)
    const remembered = draftKeys?.[originalPath]
    const draftKey = resolveEntryDraftKey(
      originalPath,
      resolvedPath,
      draftKeys,
      restoredPaths,
      failedPaths,
      holdingPath,
    )
    const unrecovered = isUnrecoveredEntry(
      originalPath,
      resolvedPath,
      draftKey,
      remembered,
      restoredPaths,
      failedPaths,
      holdingPath,
    )
    if (!remappedDraftKeys[resolvedPath] || unrecovered) {
      remappedDraftKeys[resolvedPath] = draftKey
    }
    deferredDraftKeys.add(draftKey)
    if (unrecovered) {
      failedDraftKeys.add(draftKey)
    } else {
      recoveredDraftKeys.add(draftKey)
      recoveredDraftKeys.add(originalPath)
      if (remembered) recoveredDraftKeys.add(remembered)
    }
  }
  collectOrphanRememberedDraftKeys(
    paths,
    draftKeys,
    remappedDraftKeys,
    failedDraftKeys,
    deferredDraftKeys,
  )
  const remappedStrip: RememberedTabStrip = {
    paths: remappedPaths,
    activePath: activePath ? resolvePath(activePath) : undefined,
    ...(Object.keys(remappedDraftKeys).length > 0
      ? { draftKeys: remappedDraftKeys }
      : {}),
  }
  return {
    remappedStrip,
    failedDraftKeys,
    deferredDraftKeys,
    recoveredDraftKeys,
  }
}

/** Carries over still-unrecovered remembered draft keys when persisting open tab paths. */
export function preservePendingDraftKeys(
  paths: readonly string[],
  existingDraftKeys: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!existingDraftKeys) return undefined
  const draftStore = useWorkflowDraftStoreV2()
  const workflowStore = useWorkflowStore()
  const scope = draftStore.getScope()
  const preserved: Record<string, string> = {}
  for (const [path, draftKey] of Object.entries(existingDraftKeys)) {
    if (draftStore.getDraft(draftKey) === null) continue
    if (isUnrecoveredDraftPath(scope, draftKey)) {
      preserved[path] = draftKey
      continue
    }
    if (!paths.includes(path)) continue
    const occupant = workflowStore.getWorkflowByPath(path)
    if (!occupant || projectWorkflowDraftKey(occupant) !== draftKey) {
      preserved[path] = draftKey
    }
  }
  return Object.keys(preserved).length > 0 ? preserved : undefined
}
