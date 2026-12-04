import { useSubscriptionDialog } from '@/platform/billing/subscription/composables/useSubscriptionDialog'
import {
  PROJECT_CREATE_BLOCKED_DIALOG_KEY,
  PROJECT_FORM_DIALOG_KEY
} from '@/platform/workspace/projects/projectDialogKeys'
import { useDialogStore } from '@/stores/dialogStore'

export function useProjectUpgrade() {
  const dialogStore = useDialogStore()
  const { showPricingTable } = useSubscriptionDialog()

  function openPlans() {
    dialogStore.closeDialog({ key: PROJECT_FORM_DIALOG_KEY })
    dialogStore.closeDialog({ key: PROJECT_CREATE_BLOCKED_DIALOG_KEY })
    void showPricingTable()
  }

  return { openPlans }
}
