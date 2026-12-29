import type { Project } from '@comfyorg/ingest-types'

import CopyToProjectDialogContent from '@/platform/workspace/projects/CopyToProjectDialogContent.vue'
import ProjectCreateBlockedDialogContent from '@/platform/workspace/projects/ProjectCreateBlockedDialogContent.vue'
import {
  COPY_TO_PROJECT_DIALOG_KEY,
  PROJECT_CREATE_BLOCKED_DIALOG_KEY,
  PROJECT_FORM_DIALOG_KEY,
  PROJECT_ITEM_NOT_FOUND_DIALOG_KEY,
} from '@/platform/workspace/projects/projectDialogKeys'
import ProjectFormDialogContent from '@/platform/workspace/projects/ProjectFormDialogContent.vue'
import ProjectItemNotFoundDialogContent from '@/platform/workspace/projects/ProjectItemNotFoundDialogContent.vue'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { trackCreateBlockedShown } from '@/platform/workspace/projects/projectsTelemetry'
import { useDialogStore } from '@/stores/dialogStore'

export function useProjectDialogs() {
  const dialogStore = useDialogStore()
  const projectsStore = useProjectsStore()

  function showProjectFormDialog(
    project: Project | undefined,
    onSaved?: (project: Project) => void,
  ) {
    if (!projectsStore.available) return
    dialogStore.showDialog({
      key: PROJECT_FORM_DIALOG_KEY,
      component: ProjectFormDialogContent,
      props: { project, onSaved },
      dialogComponentProps: { headless: true },
    })
  }

  function showCreateProjectDialog(onSaved?: (project: Project) => void) {
    const entry = projectsStore.createEntry
    if (entry === 'hidden') return
    if (entry === 'allowed') return showProjectFormDialog(undefined, onSaved)
    trackCreateBlockedShown(entry)
    dialogStore.showDialog({
      key: PROJECT_CREATE_BLOCKED_DIALOG_KEY,
      component: ProjectCreateBlockedDialogContent,
      props: {
        reason: entry,
        maxActive: projectsStore.quota?.max_active ?? 0,
      },
      dialogComponentProps: { headless: true },
    })
  }

  function showCopyToProjectDialog(
    workflowName: string,
    mirrorName: string,
    sourceWorkflow?: { id: string; latestVersion: number },
  ) {
    if (!projectsStore.available) return
    dialogStore.showDialog({
      key: COPY_TO_PROJECT_DIALOG_KEY,
      component: CopyToProjectDialogContent,
      props: sourceWorkflow
        ? { workflowName, mirrorName, sourceWorkflow }
        : { workflowName, mirrorName },
      dialogComponentProps: { headless: true },
    })
  }

  function showItemNotFoundDialog() {
    if (!projectsStore.available) return
    dialogStore.showDialog({
      key: PROJECT_ITEM_NOT_FOUND_DIALOG_KEY,
      component: ProjectItemNotFoundDialogContent,
      dialogComponentProps: { headless: true },
    })
  }

  return {
    showCopyToProjectDialog,
    showCreateProjectDialog,
    showItemNotFoundDialog,
    showProjectFormDialog,
  }
}
