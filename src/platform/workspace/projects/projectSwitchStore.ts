import type { ProjectSwitchOutcome } from '@comfyorg/telemetry/types'
import { defineStore } from 'pinia'
import { nextTick, ref, watch } from 'vue'

import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowTabState } from '@/platform/workflow/persistence/composables/useWorkflowTabState'
import { useWorkflowDraftStoreV2 } from '@/platform/workflow/persistence/stores/workflowDraftStoreV2'
import type { RememberedTabStrip } from '@/platform/workflow/persistence/workflowRecovery'
import {
  pendingOrphanPaths,
  reconcileRememberedDraftKeys,
  restoreTemporaryWorkflowsFromDrafts,
} from '@/platform/workflow/persistence/workflowRecovery'
import {
  confirmUnsavedWorkBeforeSwitch,
  unsavedWorkflows,
} from '@/platform/workspace/confirmUnsavedWorkBeforeSwitch'
import { projectLabel } from '@/platform/workspace/projects/projectLabel'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { trackProjectSwitched } from '@/platform/workspace/projects/projectsTelemetry'
import {
  applyRecoveryMarks,
  clearAllUnrecoveredDraftPaths,
  clearUnrecoveredDraftPaths,
  isUnrecoveredDraftPath,
  markUnrecoveredDraftPaths,
  setProjectSwitching,
} from '@/platform/workspace/projects/projectSwitchState'
import { projectWorkflowDraftKey } from '@/platform/workspace/projects/projectWorkflowRegistry'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useApp } from '@/scripts/appInstance'
import { isAbortError } from '@/utils/typeGuardUtil'

type TabStrip = RememberedTabStrip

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
    ...(Object.keys(draftKeys).length > 0 ? { draftKeys } : {}),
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
    { flush: 'sync' },
  )

  function isPersistableTab(workflow: ComfyWorkflow): boolean {
    return !workflow.isTemporary || draftStore.getDraft(workflow.path) !== null
  }

  function buildTabStrip(
    workflows: readonly ComfyWorkflow[],
    active: ComfyWorkflow | null,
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
      ...(Object.keys(draftKeys).length > 0 ? { draftKeys } : {}),
    }
  }

  function currentTabStrip(): TabStrip {
    return buildTabStrip(
      workflowStore.openWorkflows,
      workflowStore.activeWorkflow,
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
        ...(draftKeys ? { draftKeys } : {}),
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
    options: { keepDraft?: boolean } = {},
  ): Promise<void> {
    const open = workflows.filter(
      (workflow) =>
        workflowStore.isOpen(workflow) && !workflowStore.isActive(workflow),
    )
    await workflowService.closeWorkflows(open, {
      warnIfUnsaved: false,
      keepDraft: options.keepDraft,
    })
  }

  async function unregisterClosedTemporaryWorkflows(
    restoredPaths: ReadonlyMap<string, string>,
  ): Promise<void> {
    for (const createdPath of restoredPaths.values()) {
      const created = workflowStore.getWorkflowByPath(createdPath)
      if (created && created.isTemporary && !workflowStore.isOpen(created)) {
        await workflowStore.closeWorkflow(created, { keepDraft: true })
      }
    }
  }

  async function openTabStrip(
    targetStrip: TabStrip,
    holding: ComfyWorkflow,
  ): Promise<{
    opened: boolean
    remappedStrip: TabStrip
    failedDraftKeys: Set<string>
    deferredDraftKeys: Set<string>
    recoveredDraftKeys: Set<string>
  }> {
    const orphanPaths = pendingOrphanPaths(
      targetStrip.paths,
      targetStrip.draftKeys,
    )
    const candidateStrip: TabStrip =
      orphanPaths.length > 0
        ? { ...targetStrip, paths: [...targetStrip.paths, ...orphanPaths] }
        : targetStrip
    const { restoredPaths, failedPaths } = restoreTemporaryWorkflowsFromDrafts(
      candidateStrip.paths,
      { skipExistingPath: holding.path },
    )
    const {
      remappedStrip: rawRemappedStrip,
      failedDraftKeys,
      deferredDraftKeys,
      recoveredDraftKeys,
    } = reconcileRememberedDraftKeys(
      candidateStrip,
      restoredPaths,
      failedPaths,
      holding.path,
    )
    const isRestorableCandidate = (path: string) =>
      path !== holding.path &&
      !failedPaths.has(path) &&
      workflowStore.getWorkflowByPath(path) !== null
    const storedRemapped = rawRemappedStrip.paths.slice(
      0,
      targetStrip.paths.length,
    )
    const orphanRemapped = rawRemappedStrip.paths.slice(
      targetStrip.paths.length,
    )
    const restorableStored = storedRemapped.filter(isRestorableCandidate)
    const restorableOrphans = orphanRemapped.filter(
      (path, index) =>
        restoredPaths.has(orphanPaths[index]) && isRestorableCandidate(path),
    )
    const remappedStrip: TabStrip = {
      ...rawRemappedStrip,
      paths: [...storedRemapped, ...restorableOrphans],
    }
    const firstPath =
      remappedStrip.activePath &&
      restorableStored.includes(remappedStrip.activePath)
        ? remappedStrip.activePath
        : restorableStored.at(0)
    const first = firstPath ? workflowStore.getWorkflowByPath(firstPath) : null
    if (!first || !(await workflowService.openWorkflow(first))) {
      await unregisterClosedTemporaryWorkflows(restoredPaths)
      return {
        opened: false,
        remappedStrip,
        failedDraftKeys,
        deferredDraftKeys,
        recoveredDraftKeys,
      }
    }
    const firstIndex = restorableStored.indexOf(first.path)
    workflowStore.openWorkflowsInBackground(
      firstIndex >= 0
        ? {
            left: restorableStored.slice(0, firstIndex),
            right: [
              ...restorableStored.slice(firstIndex + 1),
              ...restorableOrphans,
            ],
          }
        : { left: restorableStored, right: restorableOrphans },
    )
    return {
      opened: true,
      remappedStrip,
      failedDraftKeys,
      deferredDraftKeys,
      recoveredDraftKeys,
    }
  }

  async function closeLeavingTabs(
    leaving: ComfyWorkflow[],
    holding: ComfyWorkflow,
  ): Promise<boolean> {
    await closeTabs(leaving, { keepDraft: true })
    const stillOpen = leaving.filter((workflow) =>
      workflowStore.isOpen(workflow),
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
    leavingActive: ComfyWorkflow | null,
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
    recoveredDraftKeys: ReadonlySet<string>,
    holding: ComfyWorkflow,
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
        applyRecoveryMarks(scope, recoveredDraftKeys, failedDraftKeys)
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
    discardedDrafts: ReadonlyMap<string, string>,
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
    discardedDrafts: ReadonlyMap<string, string>,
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
      const {
        opened,
        remappedStrip,
        failedDraftKeys,
        deferredDraftKeys,
        recoveredDraftKeys,
      } = await openTabStrip(targetStrip, holding)
      await finalizeTargetRestore(
        toId,
        opened,
        remappedStrip,
        failedDraftKeys,
        deferredDraftKeys,
        recoveredDraftKeys,
        holding,
      )
      return true
    } finally {
      setProjectSwitching(false)
      if (canvas && previousReadOnly !== undefined) {
        canvas.read_only = previousReadOnly
      }
    }
  }

  async function switchToOutcome(
    projectId: string,
  ): Promise<ProjectSwitchOutcome> {
    if (!projectsStore.available || isSwitching.value) return 'stayed'
    const from = projectsStore.selectedProject
    const to = projectsStore.projects.find(({ id }) => id === projectId)
    if (!from || !to || from.id === to.id) return 'stayed'
    const switchProps = {
      to_default: to.is_default,
      from_default: from.is_default,
      had_unsaved: unsavedWorkflows().length > 0,
    }
    isSwitching.value = true
    let outcomeRecorded = false
    let fallbackOutcome: ProjectSwitchOutcome = 'failed'
    const recordAbort = (cause: unknown): Promise<never> => {
      if (isAbortError(cause)) fallbackOutcome = 'stayed'
      return Promise.reject(cause)
    }
    try {
      const discardedDrafts = new Map<string, string>()
      let cancelOutcome: ProjectSwitchOutcome = 'stayed'
      const proceed = await confirmUnsavedWorkBeforeSwitch(projectLabel(to), {
        project: true,
        onDiscard: (workflows) => {
          for (const workflow of workflows) {
            discardedDrafts.set(
              workflow.path,
              projectWorkflowDraftKey(workflow),
            )
          }
        },
        onSaveFailed: () => {
          cancelOutcome = 'failed'
        },
      }).catch(recordAbort)
      const stillListed = projectsStore.projects.some(({ id }) => id === to.id)
      if (!proceed || !stillListed) {
        outcomeRecorded = true
        trackProjectSwitched({ ...switchProps, outcome: cancelOutcome })
        return cancelOutcome
      }
      const switched = await swapProjectTabs(
        from.id,
        to.id,
        [...workflowStore.openWorkflows],
        workflowStore.activeWorkflow,
        discardedDrafts,
      )
      const outcome: ProjectSwitchOutcome = switched ? 'switched' : 'failed'
      outcomeRecorded = true
      trackProjectSwitched({ ...switchProps, outcome })
      return outcome
    } finally {
      if (!outcomeRecorded) {
        trackProjectSwitched({ ...switchProps, outcome: fallbackOutcome })
      }
      isSwitching.value = false
    }
  }

  /** Makes a project active, keeping each project's open tabs; false if the user stayed. */
  async function switchTo(projectId: string): Promise<boolean> {
    return (await switchToOutcome(projectId)) === 'switched'
  }

  return { isSwitching, switchTo, switchToOutcome }
})
