import { markRaw } from 'vue'

import ProjectsPage from '@/platform/workspace/projects/ProjectsPage.vue'
import type { SidebarTabExtension } from '@/types/extensionTypes'

export const PROJECTS_SIDEBAR_TAB_ID = 'projects'

export function useProjectsSidebarTab(): SidebarTabExtension {
  return {
    id: PROJECTS_SIDEBAR_TAB_ID,
    icon: 'icon-[lucide--folder]',
    title: 'sideToolbar.projects',
    tooltip: 'sideToolbar.projects',
    label: 'sideToolbar.labels.projects',
    component: markRaw(ProjectsPage),
    type: 'vue',
    fullPage: true
  }
}
