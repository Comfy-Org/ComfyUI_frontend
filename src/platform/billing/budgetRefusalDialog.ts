import BudgetCheckUnavailableDialog from '@/platform/billing/components/BudgetCheckUnavailableDialog.vue'
import OwnerBudgetRefusalDialog from '@/platform/billing/components/OwnerBudgetRefusalDialog.vue'
import type { OwnerBudgetRefusal } from '@/platform/workflowErrors/errorCatalog/accountPreconditionRouting'
import { useDialogService } from '@/services/dialogService'
import { useDialogStore } from '@/stores/dialogStore'

const DIALOG_KEY = 'budget-refusal'

function closeBudgetRefusalDialog() {
  useDialogStore().closeDialog({ key: DIALOG_KEY })
}

/** Opens the run refusal for a hard cap with the amounts Cloud served to the Owner. */
export function showOwnerBudgetRefusalDialog(refusal: OwnerBudgetRefusal) {
  useDialogService().showLayoutDialog({
    key: DIALOG_KEY,
    component: OwnerBudgetRefusalDialog,
    props: {
      refusal,
      onClose: closeBudgetRefusalDialog
    }
  })
}

/** Opens the run refusal for a budget check outage; Try again waits `retryAfterSeconds` and never resubmits on its own. */
export function showBudgetCheckUnavailableDialog(options: {
  retryAfterSeconds: number
  onTryAgain: () => void
}) {
  useDialogService().showLayoutDialog({
    key: DIALOG_KEY,
    component: BudgetCheckUnavailableDialog,
    props: { ...options, onClose: closeBudgetRefusalDialog }
  })
}
