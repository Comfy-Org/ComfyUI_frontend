import type { Project } from '@comfyorg/ingest-types'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import ProjectCreateBlockedDialogContent from '@/platform/workspace/projects/ProjectCreateBlockedDialogContent.vue'
import ProjectFormDialogContent from '@/platform/workspace/projects/ProjectFormDialogContent.vue'
import {
  PROJECT_CREATE_BLOCKED_DIALOG_KEY,
  PROJECT_FORM_DIALOG_KEY
} from '@/platform/workspace/projects/projectDialogKeys'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useDialogStore } from '@/stores/dialogStore'

export function useProjectDialogs() {
  const { flags } = useFeatureFlags()
  const dialogStore = useDialogStore()
  const projectsStore = useProjectsStore()

  function showProjectFormDialog(
    project: Project | undefined,
    onSaved?: (project: Project) => void
  ) {
    if (!flags.projectsEnabled) return
    dialogStore.showDialog({
      key: PROJECT_FORM_DIALOG_KEY,
      component: ProjectFormDialogContent,
      props: { project, onSaved },
      dialogComponentProps: { headless: true }
    })
  }

  function showEditProjectDialog(
    project: Project,
    onSaved?: (project: Project) => void
  ) {
    showProjectFormDialog(project, onSaved)
  }

  function showCreateProjectDialog(onSaved?: (project: Project) => void) {
    const entry = projectsStore.createEntry
    if (entry === 'hidden') return
    if (entry === 'allowed') return showProjectFormDialog(undefined, onSaved)
    dialogStore.showDialog({
      key: PROJECT_CREATE_BLOCKED_DIALOG_KEY,
      component: ProjectCreateBlockedDialogContent,
      props: {
        reason: entry,
        maxActive: projectsStore.quota?.max_active ?? 0
      },
      dialogComponentProps: { headless: true }
    })
  }

  return { showCreateProjectDialog, showEditProjectDialog }
}
