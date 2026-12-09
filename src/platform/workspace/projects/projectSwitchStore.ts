import { defineStore } from 'pinia'
import { ref, watch } from 'vue'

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
import { setProjectSwitching } from '@/platform/workspace/projects/projectSwitchState'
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

export const useProjectSwitchStore = defineStore('projectSwitch', () => {
  const projectsStore = useProjectsStore()
  const workspaceStore = useTeamWorkspaceStore()
  const workflowStore = useWorkflowStore()
  const workflowService = useWorkflowService()
  const settingStore = useSettingStore()
  const draftStore = useWorkflowDraftStoreV2()
  const tabState = useWorkflowTabState()
  const tabStrips = new Map<string, TabStrip>()
  const isSwitching = ref(false)

  watch(
    () => workspaceStore.activeWorkspaceId,
    () => {
      tabStrips.clear()
    },
    { flush: 'sync' }
  )

  function isPersistableTab(workflow: ComfyWorkflow): boolean {
    return !workflow.isTemporary || draftStore.getDraft(workflow.path) !== null
  }

  function currentTabStrip(): TabStrip {
    const paths = workflowStore.openWorkflows
      .filter(isPersistableTab)
      .map(({ path }) => path)
    const active = workflowStore.activeWorkflow
    const activePath =
      active && isPersistableTab(active) ? active.path : undefined
    return { paths, activePath }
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

  async function closeTabs(workflows: ComfyWorkflow[]): Promise<void> {
    const open = workflows.filter(
      (workflow) =>
        workflowStore.isOpen(workflow) && !workflowStore.isActive(workflow)
    )
    await workflowService.closeWorkflows(open, { warnIfUnsaved: false })
  }

  async function openTabStrip(
    { paths, activePath }: TabStrip,
    holding: ComfyWorkflow
  ) {
    const restoredPaths = restoreTemporaryWorkflowsFromDrafts(paths, {
      skipExistingPath: holding.path
    })
    const resolvePath = (path: string) => restoredPaths.get(path) ?? path
    const restorable = paths
      .map(resolvePath)
      .filter((path) => workflowStore.getWorkflowByPath(path) !== null)
    const resolvedActive = activePath ? resolvePath(activePath) : undefined
    const first =
      (resolvedActive && workflowStore.getWorkflowByPath(resolvedActive)) ||
      workflowStore.getWorkflowByPath(restorable.at(0) ?? '')
    if (!first || !(await workflowService.openWorkflow(first))) return false
    const firstIndex = restorable.indexOf(first.path)
    if (firstIndex >= 0) {
      workflowStore.openWorkflowsInBackground({
        left: restorable.slice(0, firstIndex),
        right: restorable.slice(firstIndex + 1)
      })
    } else {
      workflowStore.openWorkflowsInBackground({ left: restorable })
    }
    return true
  }

  async function swapProjectTabs(
    fromId: string,
    toId: string,
    leaving: ComfyWorkflow[],
    leavingStrip: TabStrip
  ): Promise<boolean> {
    const canvas = currentCanvas()
    const previousReadOnly = canvas?.read_only
    if (canvas) canvas.read_only = true
    setProjectSwitching(true)
    try {
      const holding = await holdBlankTab()
      if (!holding) return false
      tabStrips.set(fromId, leavingStrip)
      persistTabStrip(leavingStrip)
      await closeTabs(leaving)
      projectsStore.select(toId)
      await workflowStore.syncWorkflows()
      const targetStrip = tabStrips.get(toId) ?? readPersistedTabStrip()
      if (await openTabStrip(targetStrip, holding)) {
        await closeTabs([holding])
        await workflowStore.syncWorkflows()
      }
      persistTabStrip(currentTabStrip())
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
      const proceed = await confirmUnsavedWorkBeforeSwitch(projectLabel(to), {
        project: true
      })
      if (!proceed) return false
      return await swapProjectTabs(
        from.id,
        to.id,
        [...workflowStore.openWorkflows],
        currentTabStrip()
      )
    } finally {
      isSwitching.value = false
    }
  }

  return { isSwitching, switchTo }
})
