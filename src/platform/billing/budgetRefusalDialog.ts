import BudgetCheckUnavailableDialog from '@/platform/billing/components/BudgetCheckUnavailableDialog.vue'
import OwnerBudgetRefusalDialog from '@/platform/billing/components/OwnerBudgetRefusalDialog.vue'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import type { OwnerBudgetRefusal } from '@/platform/workflowErrors/errorCatalog/accountPreconditionRouting'
import { useDialogService } from '@/services/dialogService'
import { useDialogStore } from '@/stores/dialogStore'

const DIALOG_KEY = 'budget-refusal'

function closeBudgetRefusalDialog() {
  useDialogStore().closeDialog({ key: DIALOG_KEY })
}

/** Opens the run refusal for a hard cap with the amounts Cloud served to the Owner, replacing any refusal already shown. */
export function showOwnerBudgetRefusalDialog(refusal: OwnerBudgetRefusal) {
  const canSetBudgets = useBillingCapabilities().canSetBudgets.value
  const dialogStore = useDialogStore()
  dialogStore.updateDialog({
    key: DIALOG_KEY,
    contentProps: { refusal, canSetBudgets }
  })
  useDialogService().showLayoutDialog({
    key: DIALOG_KEY,
    component: OwnerBudgetRefusalDialog,
    props: {
      refusal,
      canSetBudgets,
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
