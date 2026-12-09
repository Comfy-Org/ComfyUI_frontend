import { defineStore } from 'pinia'
import { ref, watch } from 'vue'

import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowTabState } from '@/platform/workflow/persistence/composables/useWorkflowTabState'
import { confirmUnsavedWorkBeforeSwitch } from '@/platform/workspace/confirmUnsavedWorkBeforeSwitch'
import { projectLabel } from '@/platform/workspace/projects/projectLabel'
import { setProjectSwitching } from '@/platform/workspace/projects/projectSwitchState'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

interface TabStrip {
  paths: string[]
  activePath?: string
}

export const useProjectSwitchStore = defineStore('projectSwitch', () => {
  const projectsStore = useProjectsStore()
  const workspaceStore = useTeamWorkspaceStore()
  const workflowStore = useWorkflowStore()
  const workflowService = useWorkflowService()
  const settingStore = useSettingStore()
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

  function currentTabStrip(): TabStrip {
    const paths = workflowStore.openWorkflows
      .filter(({ isTemporary }) => !isTemporary)
      .map(({ path }) => path)
    const active = workflowStore.activeWorkflow
    const activePath = active && !active.isTemporary ? active.path : undefined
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

  async function openTabStrip({ paths, activePath }: TabStrip) {
    const restorable = paths.filter(
      (path) => workflowStore.getWorkflowByPath(path) !== null
    )
    const first =
      (activePath && workflowStore.getWorkflowByPath(activePath)) ||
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
      if (await openTabStrip(targetStrip)) {
        await closeTabs([holding])
        await workflowStore.syncWorkflows()
      }
      persistTabStrip(currentTabStrip())
      return true
    } finally {
      setProjectSwitching(false)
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
