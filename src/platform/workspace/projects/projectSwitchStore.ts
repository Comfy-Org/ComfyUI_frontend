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
}

function currentCanvas(): LGraphCanvas | undefined {
  return useApp().canvas
}

function mergePendingStrip(pending: TabStrip, leaving: TabStrip): TabStrip {
  const paths = [...pending.paths]
  for (const path of leaving.paths) {
    if (!paths.includes(path)) paths.push(path)
  }
  return {
    paths,
    activePath: pending.activePath ?? leaving.activePath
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
    const paths = workflows.filter(isPersistableTab).map(({ path }) => path)
    const activePath =
      active && isPersistableTab(active) ? active.path : undefined
    return { paths, activePath }
  }

  function currentTabStrip(): TabStrip {
    return buildTabStrip(
      workflowStore.openWorkflows,
      workflowStore.activeWorkflow
    )
  }

  function persistTabStrip({ paths, activePath }: TabStrip): void {
    if (!settingStore.get('Comfy.Workflow.Persist')) return
    const activeIndex = activePath ? paths.indexOf(activePath) : -1
    tabState.setOpenPaths(paths, activeIndex)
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
      return {
        paths: open.paths,
        activePath: open.paths[open.activeIndex]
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

  async function openTabStrip(
    { paths, activePath }: TabStrip,
    holding: ComfyWorkflow
  ): Promise<{
    opened: boolean
    remappedStrip: TabStrip
    failedPaths: Set<string>
  }> {
    const { restoredPaths, failedPaths } = restoreTemporaryWorkflowsFromDrafts(
      paths,
      { skipExistingPath: holding.path }
    )
    const resolvePath = (path: string) => restoredPaths.get(path) ?? path
    const remappedStrip: TabStrip = {
      paths: paths.map(resolvePath),
      activePath: activePath ? resolvePath(activePath) : undefined
    }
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
      return { opened: false, remappedStrip, failedPaths }
    }
    const firstIndex = restorable.indexOf(first.path)
    if (firstIndex >= 0) {
      workflowStore.openWorkflowsInBackground({
        left: restorable.slice(0, firstIndex),
        right: restorable.slice(firstIndex + 1)
      })
    } else {
      workflowStore.openWorkflowsInBackground({ left: restorable })
    }
    return { opened: true, remappedStrip, failedPaths }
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

  function draftKeysForPaths(paths: Iterable<string>): string[] {
    return Array.from(paths, (path) => {
      const workflow = workflowStore.getWorkflowByPath(path)
      return workflow ? projectWorkflowDraftKey(workflow) : path
    })
  }

  async function finalizeTargetRestore(
    toId: string,
    opened: boolean,
    remappedStrip: TabStrip,
    failedPaths: ReadonlySet<string>,
    holding: ComfyWorkflow
  ): Promise<void> {
    const scope = draftStore.getScope()
    if (opened) {
      await closeTabs([holding], { keepDraft: true })
      await workflowStore.syncWorkflows()
      if (failedPaths.size > 0) {
        const merged = mergePendingStrip(remappedStrip, currentTabStrip())
        pendingRestores.set(toId, merged)
        tabStrips.set(toId, merged)
        persistTabStrip(merged)
        markUnrecoveredDraftPaths(scope, draftKeysForPaths(failedPaths))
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
      markUnrecoveredDraftPaths(scope, draftKeysForPaths(remappedStrip.paths))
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
      const { opened, remappedStrip, failedPaths } = await openTabStrip(
        targetStrip,
        holding
      )
      await finalizeTargetRestore(
        toId,
        opened,
        remappedStrip,
        failedPaths,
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
