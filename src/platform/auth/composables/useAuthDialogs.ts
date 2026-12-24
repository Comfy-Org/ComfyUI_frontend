import { useToast } from '@/components/ui/toast/toastStore'
import { leaveForSignUp } from '@/platform/cloud/signedOutPreview/signedOutPreview'
import { isPrototypeFrame } from '@/prototypes/des1417/protoMode'
import { useDialogStore } from '@/stores/dialogStore'

const lazyApiNodesSignInContent = () =>
  import('@/platform/auth/signin/ApiNodesSignInContent.vue')
const lazySignInContent = () =>
  import('@/platform/auth/signin/SignInContent.vue')
const lazyUpdatePasswordContent = () =>
  import('@/platform/auth/signin/UpdatePasswordContent.vue')
const lazyComfyOrgHeader = () =>
  import('@/platform/auth/signin/ComfyOrgHeader.vue')

export function useAuthDialogs() {
  const dialogStore = useDialogStore()

  /**
   * Shows a dialog requiring sign in for API nodes
   * @returns Promise that resolves to true if user clicks login, false if canceled
   */
  async function showApiNodesSignInDialog(
    apiNodeNames: string[],
  ): Promise<boolean> {
    const { default: ApiNodesSignInContent } = await lazyApiNodesSignInContent()

    const key = 'api-nodes-signin'

    return new Promise<boolean>((resolve) => {
      dialogStore.showDialog({
        key,
        component: ApiNodesSignInContent,
        props: {
          apiNodeNames,
          onLogin: () => showSignInDialog().then((result) => resolve(result)),
          onCancel: () => resolve(false),
        },
        dialogComponentProps: {
          headless: true,
          closable: true,
          onRemoved: () => resolve(false),
        },
      })
    }).then((result) => {
      dialogStore.closeDialog({ key })
      return result
    })
  }

  async function showSignInDialog(): Promise<boolean> {
    if (isPrototypeFrame()) {
      useToast().info('You can’t sign in to this prototype')
      return false
    }

    if (leaveForSignUp()) return false
    const [{ default: SignInContent }, { default: ComfyOrgHeader }] =
      await Promise.all([lazySignInContent(), lazyComfyOrgHeader()])

    return new Promise<boolean>((resolve) => {
      dialogStore.showDialog({
        key: 'global-signin',
        component: SignInContent,
        headerComponent: ComfyOrgHeader,
        props: {
          onSuccess: () => resolve(true),
        },
        dialogComponentProps: {
          size: 'fit',
          closable: true,
          onRemoved: () => resolve(false),
        },
      })
    }).then((result) => {
      dialogStore.closeDialog({ key: 'global-signin' })
      return result
    })
  }

  /**
   * Shows a dialog for updating the current user's password.
   */
  async function showUpdatePasswordDialog() {
    const [{ default: UpdatePasswordContent }, { default: ComfyOrgHeader }] =
      await Promise.all([lazyUpdatePasswordContent(), lazyComfyOrgHeader()])

    return dialogStore.showDialog({
      key: 'global-update-password',
      component: UpdatePasswordContent,
      headerComponent: ComfyOrgHeader,
      props: {
        requestSignIn: showSignInDialog,
        onSuccess: () =>
          dialogStore.closeDialog({ key: 'global-update-password' }),
      },
      dialogComponentProps: {
        size: 'fit',
      },
    })
  }

  return {
    showApiNodesSignInDialog,
    showSignInDialog,
    showUpdatePasswordDialog,
  }
}
