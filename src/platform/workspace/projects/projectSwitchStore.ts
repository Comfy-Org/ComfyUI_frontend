import { defineStore } from 'pinia'
import { nextTick, ref, watch } from 'vue'

import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowTabState } from '@/platform/workflow/persistence/composables/useWorkflowTabState'
import { useWorkflowDraftStoreV2 } from '@/platform/workflow/persistence/stores/workflowDraftStoreV2'
import { restoreTemporaryWorkflowsFromDrafts } from '@/platform/workflow/persistence/workflowRecovery'
import { confirmUnsavedWorkBeforeSwitch } from '@/platform/workspace/confirmUnsavedWorkBeforeSwitch'
import { projectLabel } from '@/platform/workspace/projects/projectLabel'
import {
  clearAllUnrecoveredDraftPaths,
  clearUnrecoveredDraftPaths,
  isUnrecoveredDraftPath,
  markUnrecoveredDraftPaths,
  setProjectSwitching
} from '@/platform/workspace/projects/projectSwitchState'
import { projectWorkflowDraftKey } from '@/platform/workspace/projects/projectWorkflowRegistry'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useApp } from '@/scripts/appInstance'

interface TabStrip {
  paths: string[]
  activePath?: string
  draftKeys?: Record<string, string>
}

function currentCanvas(): LGraphCanvas | undefined {
  return useApp().canvas
}

function mergePendingStrip(pending: TabStrip, leaving: TabStrip): TabStrip {
  const paths = [...pending.paths]
  const draftKeys: Record<string, string> = { ...pending.draftKeys }
  for (const path of leaving.paths) {
    if (!paths.includes(path)) {
      paths.push(path)
      if (leaving.draftKeys?.[path] && !draftKeys[path]) {
        draftKeys[path] = leaving.draftKeys[path]
      }
    }
  }
  return {
    paths,
    activePath: pending.activePath ?? leaving.activePath,
    ...(Object.keys(draftKeys).length > 0 ? { draftKeys } : {})
  }
}

export const useProjectSwitchStore = defineStore('projectSwitch', () => {
  const projectsStore = useProjectsStore()
  const workspaceStore = useTeamWorkspaceStore()
  const workflowStore = useWorkflowStore()
  const workflowService = useWorkflowService()
  const settingStore = useSettingStore()
  const draftStore = useWorkflowDraftStoreV2()
  const tabState = useWorkflowTabState()
  const tabStrips = new Map<string, TabStrip>()
  const pendingRestores = new Map<string, TabStrip>()
  const isSwitching = ref(false)

  watch(
    () => workspaceStore.activeWorkspaceId,
    () => {
      tabStrips.clear()
      pendingRestores.clear()
      clearAllUnrecoveredDraftPaths()
    },
    { flush: 'sync' }
  )

  function isPersistableTab(workflow: ComfyWorkflow): boolean {
    return !workflow.isTemporary || draftStore.getDraft(workflow.path) !== null
  }

  function buildTabStrip(
    workflows: readonly ComfyWorkflow[],
    active: ComfyWorkflow | null
  ): TabStrip {
    const persistable = workflows.filter(isPersistableTab)
    const paths = persistable.map(({ path }) => path)
    const activePath =
      active && isPersistableTab(active) ? active.path : undefined
    const draftKeys: Record<string, string> = {}
    for (const workflow of persistable) {
      draftKeys[workflow.path] = projectWorkflowDraftKey(workflow)
    }
    return {
      paths,
      activePath,
      ...(Object.keys(draftKeys).length > 0 ? { draftKeys } : {})
    }
  }

  function currentTabStrip(): TabStrip {
    return buildTabStrip(
      workflowStore.openWorkflows,
      workflowStore.activeWorkflow
    )
  }

  function persistTabStrip({ paths, activePath, draftKeys }: TabStrip): void {
    if (!settingStore.get('Comfy.Workflow.Persist')) return
    const activeIndex = activePath ? paths.indexOf(activePath) : -1
    tabState.setOpenPaths(paths, activeIndex, draftKeys)
    if (activePath && activeIndex >= 0) {
      tabState.setActivePath(activePath)
    } else {
      tabState.clearActivePathPointer()
    }
  }

  function readPersistedTabStrip(): TabStrip {
    if (!settingStore.get('Comfy.Workflow.Persist')) return { paths: [] }
    const open = tabState.getOpenPaths()
    if (open && open.paths.length > 0) {
      const draftKeys = tabState.getOpenPathDraftKeys()
      return {
        paths: open.paths,
        activePath: open.paths[open.activeIndex],
        ...(draftKeys ? { draftKeys } : {})
      }
    }
    const activePath = tabState.getActivePath()
    return activePath ? { paths: [activePath], activePath } : { paths: [] }
  }

  async function holdBlankTab(): Promise<ComfyWorkflow | null> {
    const before = workflowStore.activeWorkflow
    if ((await workflowService.loadBlankWorkflow()) === false) return null
    const holding = workflowStore.activeWorkflow
    return holding && holding !== before && holding.isTemporary ? holding : null
  }

  async function closeTabs(
    workflows: ComfyWorkflow[],
    options: { keepDraft?: boolean } = {}
  ): Promise<void> {
    const open = workflows.filter(
      (workflow) =>
        workflowStore.isOpen(workflow) && !workflowStore.isActive(workflow)
    )
    await workflowService.closeWorkflows(open, {
      warnIfUnsaved: false,
      keepDraft: options.keepDraft
    })
  }

  async function unregisterClosedTemporaryWorkflows(
    restoredPaths: ReadonlyMap<string, string>
  ): Promise<void> {
    for (const createdPath of restoredPaths.values()) {
      const created = workflowStore.getWorkflowByPath(createdPath)
      if (created && created.isTemporary && !workflowStore.isOpen(created)) {
        await workflowStore.closeWorkflow(created, { keepDraft: true })
      }
    }
  }

  function resolveEntryDraftKey(
    originalPath: string,
    resolvedPath: string,
    targetDraftKeys: Record<string, string> | undefined,
    restoredPaths: ReadonlyMap<string, string>,
    failedPaths: ReadonlySet<string>,
    holdingPath: string
  ): string {
    if (failedPaths.has(originalPath)) return originalPath
    if (restoredPaths.has(originalPath)) return resolvedPath
    const remembered = targetDraftKeys?.[originalPath]
    if (remembered) return remembered
    if (resolvedPath !== holdingPath) {
      const workflow = workflowStore.getWorkflowByPath(resolvedPath)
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
    holdingPath: string
  ): boolean {
    if (failedPaths.has(originalPath) || resolvedPath === holdingPath) {
      return false
    }
    const occupant = workflowStore.getWorkflowByPath(resolvedPath)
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
    holdingPath: string
  ): boolean {
    if (failedPaths.has(originalPath)) return true
    if (
      isEntryRecovered(
        originalPath,
        resolvedPath,
        rememberedDraftKey,
        restoredPaths,
        failedPaths,
        holdingPath
      )
    ) {
      return false
    }
    return draftStore.getDraft(draftKey) !== null
  }

  function buildRemappedStrip(
    { paths, activePath, draftKeys }: TabStrip,
    restoredPaths: ReadonlyMap<string, string>,
    failedPaths: ReadonlySet<string>,
    holdingPath: string
  ): {
    remappedStrip: TabStrip
    failedDraftKeys: Set<string>
    deferredDraftKeys: Set<string>
  } {
    const resolvePath = (path: string) => restoredPaths.get(path) ?? path
    const remappedPaths: string[] = []
    const remappedDraftKeys: Record<string, string> = {}
    const failedDraftKeys = new Set<string>()
    const deferredDraftKeys = new Set<string>()
    for (const originalPath of paths) {
      const resolvedPath = resolvePath(originalPath)
      remappedPaths.push(resolvedPath)
      const draftKey = resolveEntryDraftKey(
        originalPath,
        resolvedPath,
        draftKeys,
        restoredPaths,
        failedPaths,
        holdingPath
      )
      const unrecovered = isUnrecoveredEntry(
        originalPath,
        resolvedPath,
        draftKey,
        draftKeys?.[originalPath],
        restoredPaths,
        failedPaths,
        holdingPath
      )
      if (!remappedDraftKeys[resolvedPath] || unrecovered) {
        remappedDraftKeys[resolvedPath] = draftKey
      }
      deferredDraftKeys.add(draftKey)
      if (unrecovered) failedDraftKeys.add(draftKey)
    }
    const remappedStrip: TabStrip = {
      paths: remappedPaths,
      activePath: activePath ? resolvePath(activePath) : undefined,
      ...(Object.keys(remappedDraftKeys).length > 0
        ? { draftKeys: remappedDraftKeys }
        : {})
    }
    return { remappedStrip, failedDraftKeys, deferredDraftKeys }
  }

  async function openTabStrip(
    targetStrip: TabStrip,
    holding: ComfyWorkflow
  ): Promise<{
    opened: boolean
    remappedStrip: TabStrip
    failedDraftKeys: Set<string>
    deferredDraftKeys: Set<string>
  }> {
    const { restoredPaths, failedPaths } = restoreTemporaryWorkflowsFromDrafts(
      targetStrip.paths,
      { skipExistingPath: holding.path }
    )
    const { remappedStrip, failedDraftKeys, deferredDraftKeys } =
      buildRemappedStrip(targetStrip, restoredPaths, failedPaths, holding.path)
    const isRestorableCandidate = (path: string) =>
      path !== holding.path &&
      !failedPaths.has(path) &&
      workflowStore.getWorkflowByPath(path) !== null
    const restorable = remappedStrip.paths.filter(isRestorableCandidate)
    const firstPath =
      remappedStrip.activePath &&
      isRestorableCandidate(remappedStrip.activePath)
        ? remappedStrip.activePath
        : restorable.at(0)
    const first = firstPath ? workflowStore.getWorkflowByPath(firstPath) : null
    if (!first || !(await workflowService.openWorkflow(first))) {
      await unregisterClosedTemporaryWorkflows(restoredPaths)
      return {
        opened: false,
        remappedStrip,
        failedDraftKeys,
        deferredDraftKeys
      }
    }
    const firstIndex = restorable.indexOf(first.path)
    workflowStore.openWorkflowsInBackground(
      firstIndex >= 0
        ? {
            left: restorable.slice(0, firstIndex),
            right: restorable.slice(firstIndex + 1)
          }
        : { left: restorable }
    )
    return { opened: true, remappedStrip, failedDraftKeys, deferredDraftKeys }
  }

  async function closeLeavingTabs(
    leaving: ComfyWorkflow[],
    holding: ComfyWorkflow
  ): Promise<boolean> {
    await closeTabs(leaving, { keepDraft: true })
    const stillOpen = leaving.filter((workflow) =>
      workflowStore.isOpen(workflow)
    )
    if (stillOpen.length === 0) return true
    if (await workflowService.openWorkflow(stillOpen[0])) {
      await closeTabs([holding], { keepDraft: true })
    }
    return false
  }

  function recordLeavingStrip(
    fromId: string,
    leaving: ComfyWorkflow[],
    leavingActive: ComfyWorkflow | null
  ): void {
    const leavingStrip = buildTabStrip(leaving, leavingActive)
    const pending = pendingRestores.get(fromId)
    const stripToSave = pending
      ? mergePendingStrip(pending, leavingStrip)
      : leavingStrip
    if (pending) pendingRestores.set(fromId, stripToSave)
    tabStrips.set(fromId, stripToSave)
    persistTabStrip(stripToSave)
  }

  async function finalizeTargetRestore(
    toId: string,
    opened: boolean,
    remappedStrip: TabStrip,
    failedDraftKeys: ReadonlySet<string>,
    deferredDraftKeys: ReadonlySet<string>,
    holding: ComfyWorkflow
  ): Promise<void> {
    const scope = draftStore.getScope()
    if (opened) {
      await closeTabs([holding], { keepDraft: true })
      await workflowStore.syncWorkflows()
      if (failedDraftKeys.size > 0) {
        const merged = mergePendingStrip(remappedStrip, currentTabStrip())
        pendingRestores.set(toId, merged)
        tabStrips.set(toId, merged)
        persistTabStrip(merged)
        markUnrecoveredDraftPaths(scope, failedDraftKeys)
        return
      }
      pendingRestores.delete(toId)
      clearUnrecoveredDraftPaths(scope)
      persistTabStrip(currentTabStrip())
      return
    }
    if (remappedStrip.paths.length > 0) {
      pendingRestores.set(toId, remappedStrip)
      tabStrips.set(toId, remappedStrip)
      persistTabStrip(remappedStrip)
      markUnrecoveredDraftPaths(scope, deferredDraftKeys)
      return
    }
    pendingRestores.delete(toId)
    clearUnrecoveredDraftPaths(scope)
    persistTabStrip(currentTabStrip())
  }

  function removeDiscardedDrafts(
    discardedDrafts: ReadonlyMap<string, string>
  ): void {
    const scope = draftStore.getScope()
    for (const draftKey of discardedDrafts.values()) {
      if (!isUnrecoveredDraftPath(scope, draftKey)) {
        draftStore.removeDraft(draftKey)
      }
    }
  }

  async function swapProjectTabs(
    fromId: string,
    toId: string,
    leaving: ComfyWorkflow[],
    leavingActive: ComfyWorkflow | null,
    discardedDrafts: ReadonlyMap<string, string>
  ): Promise<boolean> {
    const canvas = currentCanvas()
    const previousReadOnly = canvas?.read_only
    if (canvas) canvas.read_only = true
    setProjectSwitching(true)
    try {
      const holding = await holdBlankTab()
      if (!holding || !(await closeLeavingTabs(leaving, holding))) return false
      removeDiscardedDrafts(discardedDrafts)
      recordLeavingStrip(fromId, leaving, leavingActive)
      projectsStore.select(toId)
      await nextTick()
      await workflowStore.syncWorkflows()
      const targetStrip = tabStrips.get(toId) ?? readPersistedTabStrip()
      const { opened, remappedStrip, failedDraftKeys, deferredDraftKeys } =
        await openTabStrip(targetStrip, holding)
      await finalizeTargetRestore(
        toId,
        opened,
        remappedStrip,
        failedDraftKeys,
        deferredDraftKeys,
        holding
      )
      return true
    } finally {
      setProjectSwitching(false)
      if (canvas && previousReadOnly !== undefined) {
        canvas.read_only = previousReadOnly
      }
    }
  }

  /** Makes a project active, keeping each project's open tabs; false if the user stayed. */
  async function switchTo(projectId: string): Promise<boolean> {
    if (!projectsStore.available || isSwitching.value) return false
    const from = projectsStore.selectedProject
    const to = projectsStore.projects.find(({ id }) => id === projectId)
    if (!from || !to || from.id === to.id) return false
    isSwitching.value = true
    try {
      const discardedDrafts = new Map<string, string>()
      const proceed = await confirmUnsavedWorkBeforeSwitch(projectLabel(to), {
        project: true,
        onDiscard: (workflows) => {
          for (const workflow of workflows) {
            discardedDrafts.set(
              workflow.path,
              projectWorkflowDraftKey(workflow)
            )
          }
        }
      })
      if (!proceed) return false
      return await swapProjectTabs(
        from.id,
        to.id,
        [...workflowStore.openWorkflows],
        workflowStore.activeWorkflow,
        discardedDrafts
      )
    } finally {
      isSwitching.value = false
    }
  }

  return { isSwitching, switchTo }
})
