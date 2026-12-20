import type { Component } from 'vue'
import { watch } from 'vue'
import type { ComponentAttrs } from 'vue-component-type-helpers'

import { useTelemetry } from '@comfyorg/telemetry'

import BudgetCheckUnavailableDialog from '@/platform/billing/components/BudgetCheckUnavailableDialog.vue'
import OwnerBudgetRefusalDialog from '@/platform/billing/components/OwnerBudgetRefusalDialog.vue'
import type { OwnerBudgetRefusal } from '@/platform/workflowErrors/errorCatalog/accountPreconditionRouting'
import {
  ownerBudgetRefusal,
  servedBudgetCapRefusal,
} from '@/platform/workflowErrors/errorCatalog/accountPreconditionRouting'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import { useDialogService } from '@/services/dialogService'
import { useDialogStore } from '@/stores/dialogStore'

const DIALOG_KEY = 'budget-refusal'

let stopWatchingScope = () => {}

function closeBudgetRefusalDialog() {
  stopWatchingScope()
  useDialogStore().closeDialog({ key: DIALOG_KEY })
}

function closeWhenWorkspaceScopeChanges() {
  const identity = useWorkspaceIdentity()
  return watch(
    () => [identity.identityGeneration, identity.activeWorkspaceId],
    closeBudgetRefusalDialog,
  )
}

function showLatestBudgetRefusal<C extends Component>(
  component: C,
  props: ComponentAttrs<C>,
) {
  closeBudgetRefusalDialog()
  useDialogService().showLayoutDialog({ key: DIALOG_KEY, component, props })
  stopWatchingScope = closeWhenWorkspaceScopeChanges()
}

/** Opens the refusal for a hard cap with the amounts Cloud served to the Owner, replacing any refusal already shown; `heldJob` words it for resuming a held job. */
export function showOwnerBudgetRefusalDialog(
  refusal: OwnerBudgetRefusal,
  { heldJob = false }: { heldJob?: boolean } = {},
) {
  showLatestBudgetRefusal(OwnerBudgetRefusalDialog, {
    refusal,
    heldJob,
    onClose: closeBudgetRefusalDialog,
  })
}

/** Reports a hard-cap refusal that a member sees in the run error; any other refusal reports nothing. */
export function trackMemberBudgetRefusalViewed(response: unknown) {
  const refusal = servedBudgetCapRefusal(response)
  if (!refusal) return
  useTelemetry()?.trackBillingEvent({
    operation: 'budget_refusal',
    stage: 'viewed',
    outcome: 'pending',
    reason: refusal.reason,
    view: 'member',
    has_reset_date: refusal.hasResetDate,
  })
}

/** Opens the Owner's refusal when Cloud served the budget's amounts; otherwise reports the member's view of it. */
export function showServedBudgetRefusal(response: unknown) {
  const owner = ownerBudgetRefusal(response)
  if (owner) showOwnerBudgetRefusalDialog(owner)
  else trackMemberBudgetRefusalViewed(response)
}

/** Opens the run refusal for a budget check outage, replacing any refusal already shown; Try again waits `retryAfterSeconds`, never resubmits on its own, and `onTryAgain` says whether it resubmitted. */
export function showBudgetCheckUnavailableDialog({
  retryAfterSeconds,
  onTryAgain,
}: {
  retryAfterSeconds: number
  onTryAgain: () => 'resubmitted' | 'workflow_changed'
}) {
  showLatestBudgetRefusal(BudgetCheckUnavailableDialog, {
    availableAt: Date.now() + retryAfterSeconds * 1000,
    onTryAgain: () => {
      const result = onTryAgain()
      useTelemetry()?.trackBillingEvent({
        operation: 'budget_check_unavailable',
        stage: 'retried',
        outcome: 'pending',
        result,
      })
    },
    onClose: closeBudgetRefusalDialog,
  })
  useTelemetry()?.trackBillingEvent({
    operation: 'budget_check_unavailable',
    stage: 'viewed',
    outcome: 'pending',
  })
}
