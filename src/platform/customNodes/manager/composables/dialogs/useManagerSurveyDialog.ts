import ManagerSurveyDialog from '@/platform/customNodes/manager/components/survey/ManagerSurveyDialog.vue'
import { useDialogService } from '@/services/dialogService'
import { useDialogStore } from '@/stores/dialogStore'

const DIALOG_KEY = 'global-manager-survey'

export function useManagerSurveyDialog() {
  const dialogService = useDialogService()
  const dialogStore = useDialogStore()

  function hide() {
    dialogStore.closeDialog({ key: DIALOG_KEY })
  }

  function show() {
    dialogService.showLayoutDialog({
      key: DIALOG_KEY,
      component: ManagerSurveyDialog,
      props: {
        onClose: hide,
      },
    })
  }

  return {
    show,
    hide,
  }
}
