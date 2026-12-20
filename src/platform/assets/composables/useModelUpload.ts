import { computed } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import UploadModelDialog from '@/platform/assets/components/UploadModelDialog.vue'
import UploadModelDialogHeader from '@/platform/assets/components/UploadModelDialogHeader.vue'
import type { UploadDestination } from '@/platform/assets/composables/useUploadModelFile'
import type {
  UploadModelDialogContext,
  UploadModelSuccess,
} from '@/platform/assets/types/modelImport'
import UploadModelUpgradeModal from '@/platform/assets/components/UploadModelUpgradeModal.vue'
import UploadModelUpgradeModalHeader from '@/platform/assets/components/UploadModelUpgradeModalHeader.vue'
import { useDialogStore } from '@/stores/dialogStore'

type UploadModelContextResolver = () => UploadModelDialogContext | undefined

const uploadDialogComponentProps = {
  flush: true,
  size: 'fit',
} as const

export function useModelUpload(
  onUploadSuccess?: (result: UploadModelSuccess) => Promise<unknown> | void,
  uploadContext?: UploadModelDialogContext | UploadModelContextResolver,
) {
  const dialogStore = useDialogStore()
  const { flags } = useFeatureFlags()
  const isUploadButtonEnabled = computed(() => flags.modelUploadButtonEnabled)

  function resolveUploadContext() {
    return typeof uploadContext === 'function' ? uploadContext() : uploadContext
  }

  function openUploadDialog(initialDestination?: UploadDestination) {
    dialogStore.showDialog({
      key: 'upload-model',
      headerComponent: UploadModelDialogHeader,
      component: UploadModelDialog,
      props: {
        uploadContext: resolveUploadContext(),
        initialDestination,
        onUploadSuccess: async (result: UploadModelSuccess) => {
          await onUploadSuccess?.(result)
        },
      },
      dialogComponentProps: uploadDialogComponentProps,
    })
  }

  function showUploadDialog() {
    if (!flags.privateModelsEnabled) {
      dialogStore.showDialog({
        key: 'upload-model-upgrade',
        headerComponent: UploadModelUpgradeModalHeader,
        component: UploadModelUpgradeModal,
        dialogComponentProps: uploadDialogComponentProps,
      })
    } else {
      openUploadDialog()
    }
  }

  function showDeploymentUploadDialog() {
    openUploadDialog('deployment')
  }

  return { isUploadButtonEnabled, showUploadDialog, showDeploymentUploadDialog }
}
