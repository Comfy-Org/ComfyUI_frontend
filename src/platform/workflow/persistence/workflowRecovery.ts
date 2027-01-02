import { getLegacyWorkflowId } from '@comfyorg/graph-model/workflowId'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import {
  zComfyWorkflow,
  zComfyWorkflow1,
} from '@comfyorg/graph-model/workflowSchema'
import { reportError } from '@comfyorg/telemetry/reportError'
import { isEqual } from 'es-toolkit'

import { safeLocalStorage } from '@/base/storage/safeStorage'
import { useSettingStore } from '@/platform/settings/settingStore'
import { canCaptureCanvas } from '@/platform/workflow/core/canvasTrackerOwnership'
import {
  ComfyWorkflow,
  useWorkflowStore,
} from '@/platform/workflow/management/stores/workflowStore'
import {
  isProjectSwitching,
  isUnrecoveredDraftPath,
} from '@/platform/workspace/projects/projectSwitchState'
import {
  getProjectWorkflowMeta,
  projectWorkflowDraftKey,
} from '@/platform/workspace/projects/projectWorkflowRegistry'
import { useApp } from '@/scripts/appInstance'
import { getPathDetails, isValidUuid } from '@/utils/formatUtil'

import {
  isDraftPayloadStoreReady,
  secureUnconfirmedPayloads,
} from './base/draftPayloadStore'
import { isStorageAvailable, readOpenPaths } from './base/storageIO'
import { getWorkflowPersistenceScope } from './base/storageKeys'
import { withWorkflowViewState } from './base/workflowViewState'
import { useWorkflowTabState } from './composables/useWorkflowTabState'
import { useWorkflowDraftStoreV2 } from './stores/workflowDraftStoreV2'

function recoveryAvailable(settings: ReturnType<typeof useSettingStore>) {
  if (
    !settings.get('Comfy.Workflow.Persist') ||
    !isStorageAvailable() ||
    !isDraftPayloadStoreReady() ||
    isProjectSwitching() ||
    safeLocalStorage.backend !== 'localStorage'
  )
    return false

  return true
}

function recoveryTabs(
  workflowStore: ReturnType<typeof useWorkflowStore>,
  active: ComfyWorkflow,
) {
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
    return null

  return { paths, activeIndex }
}

function checkpointTabs(
  paths: string[],
  activeIndex: number,
  tabState: ReturnType<typeof useWorkflowTabState>,
) {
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

  return true
}

type RecoverySnapshot = { workflow: ComfyWorkflow; data: string | null }

function checkpointActiveDraft(
  active: ComfyWorkflow,
  snapshots: RecoverySnapshot[],
  draftStore: ReturnType<typeof useWorkflowDraftStoreV2>,
) {
  const activeDraftKey = projectWorkflowDraftKey(active)
  if (isUnrecoveredDraftPath(draftStore.getScope(), activeDraftKey)) {
    return false
  }
  const current = snapshots.find(
    ({ workflow }) => workflow.path === active.path,
  )
  if (
    current &&
    (current.data === null ||
      !draftStore.saveDraft(
        activeDraftKey,
        current.data,
        {
          name: active.key,
          isTemporary: active.isTemporary,
          isModified: active.isModified,
        },
        {
          evict: false,
          minUpdatedAt: active.lastModified,
          baseContent: active.originalContent,
        },
      ))
  )
    return false
  return secureUnconfirmedPayloads()
}

function verifySnapshots(
  snapshots: RecoverySnapshot[],
  draftStore: ReturnType<typeof useWorkflowDraftStoreV2>,
) {
  return snapshots.every(({ workflow, data }) => {
    const draft = draftStore.getDraft(projectWorkflowDraftKey(workflow), {
      fresh: true,
    })
    return (
      data !== null &&
      draft?.data === data &&
      draft.name === workflow.key &&
      draft.isTemporary === workflow.isTemporary &&
      draft.isModified !== false &&
      draft.updatedAt >= workflow.lastModified
    )
  })
}

export function checkpointWorkflowRecovery(): boolean {
  const settings = useSettingStore()
  if (!recoveryAvailable(settings)) return false
  const workflowStore = useWorkflowStore()
  const active: ComfyWorkflow | null = workflowStore.activeWorkflow
  const activeTracker = active?.changeTracker
  if (!active || !activeTracker || !canCaptureCanvas(activeTracker))
    return false

  const tabs = recoveryTabs(workflowStore, active)
  if (!tabs) return false
  const draftStore = useWorkflowDraftStoreV2()
  if (draftStore.isPersistencePaused()) return false
  const tabState = useWorkflowTabState()
  const restoreView = {
    enabled: settings.get('Comfy.EnableWorkflowViewRestore'),
  }

  try {
    const app = useApp()
    if (active.graph && active.graph !== app.rootGraph) return false
    if (!canCheckpointModified(workflowStore, draftStore)) return false
    const snapshots = workflowStore.modifiedWorkflows.map((workflow) => {
      const isActive = workflow.path === active.path
      const captureLive = isActive && !activeTracker.hasPreview
      const graph = captureLive
        ? (app.rootGraph.serialize() as unknown as ComfyWorkflowJSON)
        : workflow.activeState
      const view = captureLive
        ? active.graph && app.hasPendingCamera(active.graph)
          ? undefined
          : app.canvasOrUndefined?.ds
        : workflow.changeTracker?.ds
      return {
        workflow,
        data: graph
          ? JSON.stringify(withWorkflowViewState(graph, view, restoreView))
          : null,
      }
    })
    if (!checkpointActiveDraft(active, snapshots, draftStore)) return false
    if (!checkpointTabs(tabs.paths, tabs.activeIndex, tabState)) return false
    return verifySnapshots(snapshots, draftStore)
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'error_persisting_workflow_recovery',
    })
    return false
  }
}

function canCheckpointModified(
  workflowStore: ReturnType<typeof useWorkflowStore>,
  draftStore: ReturnType<typeof useWorkflowDraftStoreV2>,
) {
  if (
    workflowStore.modifiedWorkflows.some(
      (workflow) =>
        Boolean(getProjectWorkflowMeta(workflow.instanceId)) ||
        isUnrecoveredDraftPath(
          draftStore.getScope(),
          projectWorkflowDraftKey(workflow),
        ),
    )
  ) {
    return false
  }
  return true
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
): RestoreDraftOutcome {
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
    return { status: 'restored', path: restored.path }
  }
  if (draftStore.tryMoveDraft(path, restored.path, restored.key)) {
    restored.lastModified = draft.updatedAt
    return { status: 'restored', path: restored.path }
  }
  if (!workflowStore.isOpen(restored)) {
    void workflowStore.closeWorkflow(restored, { keepDraft: true })
  }
  return { status: 'failed' }
}

/**
 * Draft restoration is synchronous so project-switch recovery can reconcile
 * tab identities before allowing editing again. Both workflow schemas use
 * synchronous validation. A legacy root ID is retained after validating the
 * rest of the graph independently of that ID.
 */
function validateTemporaryDraftGraph(data: unknown): ComfyWorkflowJSON | null {
  if (typeof data !== 'object' || data === null) return null
  const { input, legacyId } = separateLegacyId(data)
  const result =
    'version' in data && data.version === 1
      ? zComfyWorkflow1.safeParse(input)
      : zComfyWorkflow.safeParse(input)
  if (!result.success) return null
  return legacyId ? { ...result.data, id: legacyId } : result.data
}

function separateLegacyId(data: object) {
  if (!('id' in data) || isValidUuid(data.id)) return { input: data }
  const { id, ...input } = data
  return {
    input,
    legacyId: typeof id === 'string' ? getLegacyWorkflowId(id) : undefined,
  }
}

type RestoreDraftOutcome =
  | { status: 'skipped' }
  | { status: 'restored'; path: string }
  | { status: 'failed' }

function restoreSingleTemporaryDraft(
  path: string,
  options: { skipExistingPath?: string; validateGraph?: boolean },
): RestoreDraftOutcome {
  const workflowStore = useWorkflowStore()
  const draftStore = useWorkflowDraftStoreV2()
  const { skipExistingPath, validateGraph } = options
  const existing = workflowStore.getWorkflowByPath(path)
  if (existing && existing.path !== skipExistingPath) {
    return { status: 'skipped' }
  }
  const draft = draftStore.getDraft(path)
  if (!draft?.isTemporary) return { status: 'skipped' }
  const restoreDefault = (err: unknown) => {
    console.warn('Failed to parse workflow draft, creating with default', err)
    if (!draftStore.removeDraft(path)) return { status: 'failed' as const }
    return {
      status: 'restored' as const,
      path: workflowStore.createTemporary(draft.name).path,
    }
  }
  try {
    const parsed: unknown = JSON.parse(draft.data)
    const workflowData = validateGraph
      ? validateTemporaryDraftGraph(parsed)
      : (parsed as ComfyWorkflowJSON)
    if (!workflowData) return restoreDefault('Invalid temporary workflow draft')
    if (!skipExistingPath)
      return restoreAtOriginalPath(path, draft, workflowData)
    return restoreRemappedTemporaryDraft(path, draft, workflowData)
  } catch (err) {
    return restoreDefault(err)
  }
}

function restoreAtOriginalPath(
  path: string,
  draft: { name: string; updatedAt: number },
  workflowData: ComfyWorkflowJSON,
): RestoreDraftOutcome {
  const workflowStore = useWorkflowStore()
  const restored = workflowStore.createTemporary(draft.name, workflowData, {
    allowProtectedPath: path,
  })
  if (restored.path === path) {
    restored.lastModified = draft.updatedAt
  }
  return { status: 'restored', path: restored.path }
}

/** Recovers temporary workflows from their stored drafts and returns remapped and failed paths. */
export function restoreTemporaryWorkflowsFromDrafts(
  paths: readonly string[],
  options: { skipExistingPath?: string; validateGraph?: boolean } = {},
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
    const outcome = restoreSingleTemporaryDraft(path, options)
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
