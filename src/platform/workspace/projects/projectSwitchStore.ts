import { defineStore } from 'pinia'
import { ref } from 'vue'

import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { confirmUnsavedWorkBeforeSwitch } from '@/platform/workspace/confirmUnsavedWorkBeforeSwitch'
import { projectLabel } from '@/platform/workspace/projects/projectLabel'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'

interface TabStrip {
  paths: string[]
  activePath?: string
}

export const useProjectSwitchStore = defineStore('projectSwitch', () => {
  const projectsStore = useProjectsStore()
  const workflowStore = useWorkflowStore()
  const workflowService = useWorkflowService()
  const tabStrips = new Map<string, TabStrip>()
  const isSwitching = ref(false)

  function currentTabStrip(): TabStrip {
    return {
      paths: workflowStore.openWorkflows.map(({ path }) => path),
      activePath: workflowStore.activeWorkflow?.path
    }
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
    workflowStore.openWorkflowsInBackground({ left: restorable })
    return true
  }

  /** Makes a project active, keeping each project's open tabs; false if the user stayed. */
  async function switchTo(projectId: string): Promise<boolean> {
    const from = projectsStore.selectedProject
    const to = projectsStore.projects.find(({ id }) => id === projectId)
    if (!from || !to || from.id === to.id || isSwitching.value) return false
    isSwitching.value = true
    try {
      if (
        !(await confirmUnsavedWorkBeforeSwitch(projectLabel(to), {
          project: true
        }))
      )
        return false
      const leaving = [...workflowStore.openWorkflows]
      const leavingStrip = currentTabStrip()
      const holding = await holdBlankTab()
      if (!holding) return false
      tabStrips.set(from.id, leavingStrip)
      await closeTabs(leaving)
      projectsStore.select(to.id)
      await workflowStore.syncWorkflows()
      if (await openTabStrip(tabStrips.get(to.id) ?? { paths: [] })) {
        await closeTabs([holding])
        await workflowStore.syncWorkflows()
      }
      return true
    } finally {
      isSwitching.value = false
    }
  }

  return { isSwitching, switchTo }
})
