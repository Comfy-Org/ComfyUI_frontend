import { defineAsyncComponent } from 'vue'

import { useDialogService } from '@/services/dialogService'
import { useDialogStore } from '@/stores/dialogStore'

const DIALOG_KEY = 'global-comfyhub-publish'

const ComfyHubPublishDialog = defineAsyncComponent(
  () =>
    import('@/platform/workflow/sharing/components/publish/ComfyHubPublishDialog.vue'),
)

export function useComfyHubPublishDialog() {
  const dialogService = useDialogService()
  const dialogStore = useDialogStore()

  function hide() {
    dialogStore.closeDialog({ key: DIALOG_KEY })
  }

  function show() {
    dialogService.showLayoutDialog({
      key: DIALOG_KEY,
      component: ComfyHubPublishDialog,
      props: {
        onClose: hide,
      },
    })
  }

  async function showPublishDialog(): Promise<void> {
    dialogService.showLayoutDialog({
      key: DIALOG_KEY,
      component: ComfyHubPublishDialog,
      props: {
        onClose: hide,
        'data-testid': 'publish-dialog',
      },
    })
  }

  return {
    show,
    hide,
    showPublishDialog,
  }
}
