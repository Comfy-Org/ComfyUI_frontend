import OwnerBudgetRefusalDialog from '@/platform/billing/components/OwnerBudgetRefusalDialog.vue'
import type { OwnerBudgetRefusal } from '@/platform/workflowErrors/errorCatalog/accountPreconditionRouting'
import { useDialogService } from '@/services/dialogService'
import { useDialogStore } from '@/stores/dialogStore'

const DIALOG_KEY = 'budget-refusal'

/** Opens the run refusal for a hard cap with the amounts Cloud served to the Owner. */
export function showOwnerBudgetRefusalDialog(refusal: OwnerBudgetRefusal) {
  useDialogService().showLayoutDialog({
    key: DIALOG_KEY,
    component: OwnerBudgetRefusalDialog,
    props: {
      refusal,
      onClose: () => useDialogStore().closeDialog({ key: DIALOG_KEY })
    }
  })
}
