import { watch } from 'vue'

import { isCloud } from '@/platform/distribution/types'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import {
  PROJECTS_SIDEBAR_TAB_ID,
  useProjectsSidebarTab
} from '@/platform/workspace/projects/useProjectsSidebarTab'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'

export function registerProjectsSidebarTab(): () => void {
  if (!isCloud) return () => undefined

  const projectsStore = useProjectsStore()
  const workspaceStore = useTeamWorkspaceStore()
  const sidebarTabStore = useSidebarTabStore()

  const stopWorkspaceWatch = watch(
    () => workspaceStore.activeWorkspaceId,
    (workspaceId) => {
      if (workspaceId) void projectsStore.load()
    },
    { immediate: true }
  )

  const stopAvailabilityWatch = watch(
    () => projectsStore.available,
    (available) => {
      const registered = sidebarTabStore.sidebarTabs.some(
        (tab) => tab.id === PROJECTS_SIDEBAR_TAB_ID
      )
      if (available && !registered) {
        sidebarTabStore.registerSidebarTab(useProjectsSidebarTab(), {
          before: 'assets'
        })
      } else if (!available && registered) {
        sidebarTabStore.unregisterSidebarTab(PROJECTS_SIDEBAR_TAB_ID)
      }
    },
    { immediate: true }
  )

  return () => {
    stopWorkspaceWatch()
    stopAvailabilityWatch()
  }
}
