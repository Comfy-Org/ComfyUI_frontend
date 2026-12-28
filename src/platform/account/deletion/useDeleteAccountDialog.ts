import { DELETE_ACCOUNT_DIALOG_KEY } from '@/platform/account/deletion/constants'
import { useDialogStore } from '@/stores/dialogStore'

export function useDeleteAccountDialog() {
  const dialogStore = useDialogStore()

  async function showDeleteAccountDialog(email: string) {
    const { default: component } =
      await import('@/platform/account/deletion/DeleteAccountDialogContent.vue')
    return dialogStore.showDialog({
      key: DELETE_ACCOUNT_DIALOG_KEY,
      component,
      props: { email },
      dialogComponentProps: { headless: true },
    })
  }

  return { showDeleteAccountDialog }
}
