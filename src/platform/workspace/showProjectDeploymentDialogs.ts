import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import ProjectDeploymentPickDialogContent from '@/platform/workspace/components/dialogs/ProjectDeploymentPickDialogContent.vue'
import ProjectDeploymentUnavailableDialogContent from '@/platform/workspace/components/dialogs/ProjectDeploymentUnavailableDialogContent.vue'
import { enqueuePrompt } from '@/services/dialogService'
import { useDialogStore } from '@/stores/dialogStore'

const PICK_DIALOG_KEY = 'project-deployment-pick'
const UNAVAILABLE_DIALOG_KEY = 'project-deployment-unavailable'

export interface ProjectDeploymentPickDialogOptions {
  projectName: string
  sharedCloudAllowed: boolean
  deployments: readonly WorkspaceDeployment[]
}

export function showProjectDeploymentPickDialog(
  options: ProjectDeploymentPickDialogOptions,
): Promise<string | null | undefined> {
  return enqueuePrompt<string | null | undefined>(
    PICK_DIALOG_KEY,
    (resolve) => {
      const dialogStore = useDialogStore()
      dialogStore.showDialog({
        key: PICK_DIALOG_KEY,
        component: ProjectDeploymentPickDialogContent,
        props: {
          ...options,
          onResult: (deploymentId: string | null | undefined) => {
            resolve(deploymentId)
            dialogStore.closeDialog({ key: PICK_DIALOG_KEY })
          },
        },
        dialogComponentProps: {
          headless: true,
          onRemoved: () => resolve(undefined),
        },
      })
    },
  )
}

export function showProjectDeploymentUnavailableDialog(
  projectName: string,
): Promise<void> {
  return enqueuePrompt<void>(UNAVAILABLE_DIALOG_KEY, (resolve) => {
    const dialogStore = useDialogStore()
    dialogStore.showDialog({
      key: UNAVAILABLE_DIALOG_KEY,
      component: ProjectDeploymentUnavailableDialogContent,
      props: {
        projectName,
        onClose: () => {
          resolve()
          dialogStore.closeDialog({ key: UNAVAILABLE_DIALOG_KEY })
        },
      },
      dialogComponentProps: {
        headless: true,
        onRemoved: () => resolve(),
      },
    })
  })
}
