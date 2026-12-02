import type { Component } from 'vue'
import type { ComponentAttrs } from 'vue-component-type-helpers'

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

function showLatestBudgetRefusal<C extends Component>(
  component: C,
  props: ComponentAttrs<C>
) {
  closeBudgetRefusalDialog()
  useDialogService().showLayoutDialog({ key: DIALOG_KEY, component, props })
}

/** Opens the run refusal for a hard cap with the amounts Cloud served to the Owner, replacing any refusal already shown. */
export function showOwnerBudgetRefusalDialog(refusal: OwnerBudgetRefusal) {
  showLatestBudgetRefusal(OwnerBudgetRefusalDialog, {
    refusal,
    canSetBudgets: useBillingCapabilities().canSetBudgets.value,
    onClose: closeBudgetRefusalDialog
  })
}

/** Opens the run refusal for a budget check outage, replacing any refusal already shown; Try again waits `retryAfterSeconds` and never resubmits on its own. */
export function showBudgetCheckUnavailableDialog(options: {
  retryAfterSeconds: number
  onTryAgain: () => void
}) {
  showLatestBudgetRefusal(BudgetCheckUnavailableDialog, {
    ...options,
    onClose: closeBudgetRefusalDialog
  })
}
