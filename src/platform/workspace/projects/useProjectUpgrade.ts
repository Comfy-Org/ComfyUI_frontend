import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { useProjectPlans } from '@/platform/workspace/ports/projectPlans'
import {
  PROJECT_CREATE_BLOCKED_DIALOG_KEY,
  PROJECT_FORM_DIALOG_KEY
} from '@/platform/workspace/projects/projectDialogKeys'
import { useDialogStore } from '@/stores/dialogStore'

export function useProjectUpgrade() {
  const dialogStore = useDialogStore()
  const toast = useToast()
  const { showPricingTable } = useProjectPlans()

  async function openPlans() {
    if (!(await showPricingTable())) {
      toast.error(t('projects.errors.plansUnavailable'))
      return
    }
    dialogStore.closeDialog({ key: PROJECT_FORM_DIALOG_KEY })
    dialogStore.closeDialog({ key: PROJECT_CREATE_BLOCKED_DIALOG_KEY })
  }

  return { openPlans }
}
