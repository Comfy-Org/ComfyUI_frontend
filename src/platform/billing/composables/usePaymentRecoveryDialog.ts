import { computed, shallowRef, toValue, watch } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import { useTelemetry } from '@comfyorg/telemetry'
import type { PaymentRecoverySurface } from '@comfyorg/telemetry/types'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { i18n } from '@/i18n'
import type { BillingPortalOutcome } from '@/platform/billing/composables/types'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { reportError } from '@comfyorg/telemetry/reportError'
import SubscriptionPausedDialog from '@/platform/billing/components/SubscriptionPausedDialog.vue'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useDialogService } from '@/services/dialogService'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import { useDialogStore } from '@/stores/dialogStore'
import { formatCurrencyCents } from '@/utils/numberUtil'

const DIALOG_KEY = 'subscription-paused'

const PAY_INVOICE_SURFACES: ReadonlySet<PaymentRecoverySurface> = new Set([
  'paused_dialog',
  'status_banner',
  'pricing_notice'
])

type PaymentRecoveryAction = 'update_payment' | 'pay_invoice'

const paymentPortalRequest = shallowRef<Promise<BillingPortalOutcome> | null>(
  null
)

/** Whether the server refused top-up because a subscription payment is past due. */
export function isTopUpDeniedPastDue(denial: string | undefined): boolean {
  return denial === 'payment_past_due'
}

/** Opens the Update payment dialog, offering the portal only with `can_manage_billing`. */
export function usePaymentRecoveryDialog() {
  const { manageSubscription, renewalInvoice, subscription } =
    useBillingContext()
  const workspaceIdentity = useWorkspaceIdentity()
  const {
    canManageBilling,
    hasResolvedCapabilities,
    paymentRecoveryAvailable,
    runWorkflowsDenial,
    refresh: refreshCapabilities
  } = useBillingCapabilities()
  const dialogService = useDialogService()
  const dialogStore = useDialogStore()
  const { toastErrorHandler } = useErrorHandling()
  const { flags } = useFeatureFlags()

  const payInvoiceAmount = computed(() => {
    const invoice = flags.v1PaymentRecovery ? renewalInvoice.value : null
    return invoice
      ? formatCurrencyCents(
          i18n.global.locale.value,
          invoice.amount_due,
          invoice.currency
        )
      : null
  })

  const isUpdatingPayment = computed(() => paymentPortalRequest.value !== null)
  const runDeniedPaymentPastDue = computed(
    () => runWorkflowsDenial.value === 'payment_past_due'
  )
  const paymentRecoveryLock = computed<'owner' | 'member' | null>(() =>
    paymentRecoveryAvailable.value
      ? 'owner'
      : runDeniedPaymentPastDue.value
        ? 'member'
        : null
  )

  function closePaymentRecoveryDialog() {
    dialogStore.closeDialog({ key: DIALOG_KEY })
  }

  function showUpdatingPayment(isUpdatingPayment: boolean) {
    dialogStore.updateDialog({
      key: DIALOG_KEY,
      contentProps: { isUpdatingPayment }
    })
  }

  async function requestPaymentPortal(): Promise<BillingPortalOutcome> {
    try {
      return await manageSubscription()
    } catch (error) {
      reportError(error, {
        surface: 'billing',
        errorType: 'payment_recovery_portal_failure'
      })
      toastErrorHandler(error)
      return { ok: false, reason: 'failed' }
    }
  }

  async function openPaymentPortal(): Promise<BillingPortalOutcome> {
    showUpdatingPayment(true)
    const outcome = await requestPaymentPortal()
    showUpdatingPayment(false)
    if (outcome.ok) closePaymentRecoveryDialog()
    return outcome
  }

  const statusRead = computed(() => subscription.value !== null)

  function reportShown(surface: PaymentRecoverySurface) {
    useTelemetry()?.trackPaymentRecoveryShown({
      surface,
      workspace_id: workspaceIdentity.activeWorkspaceId,
      can_manage_billing: canManageBilling.value,
      renewal_invoice_available: statusRead.value
        ? renewalInvoice.value !== null
        : null
    })
  }

  function reportShownWhile(
    surface: PaymentRecoverySurface,
    shown: MaybeRefOrGetter<boolean>,
    open: MaybeRefOrGetter<boolean> = true
  ) {
    let reportedWorkspaceId: string | null | undefined
    watch(
      () =>
        [
          toValue(shown),
          toValue(open),
          hasResolvedCapabilities.value,
          workspaceIdentity.activeWorkspaceId
        ] as const,
      ([visible, present, resolved, workspaceId]) => {
        if (!present) {
          reportedWorkspaceId = undefined
          return
        }
        if (!resolved) {
          if (reportedWorkspaceId !== workspaceId)
            reportedWorkspaceId = undefined
          return
        }
        if (!visible) {
          reportedWorkspaceId = undefined
          return
        }
        if (reportedWorkspaceId === workspaceId) return
        reportedWorkspaceId = workspaceId
        reportShown(surface)
      },
      { immediate: true }
    )
  }

  /** Opens the billing portal once at a time; the dialog closes only when the portal opened. */
  function shownAction(surface: PaymentRecoverySurface): PaymentRecoveryAction {
    return payInvoiceAmount.value && PAY_INVOICE_SURFACES.has(surface)
      ? 'pay_invoice'
      : 'update_payment'
  }

  function updatePayment(
    surface: PaymentRecoverySurface,
    action: PaymentRecoveryAction = shownAction(surface)
  ): Promise<BillingPortalOutcome> {
    useTelemetry()?.trackPaymentRecoveryClicked({
      surface,
      workspace_id: workspaceIdentity.activeWorkspaceId,
      action
    })
    paymentPortalRequest.value ??= openPaymentPortal().finally(() => {
      paymentPortalRequest.value = null
    })
    return paymentPortalRequest.value
  }

  async function updatePaymentFromDialog(
    action: PaymentRecoveryAction,
    onPortalOpened?: () => void
  ) {
    const outcome = await updatePayment('paused_dialog', action)
    if (outcome.ok) onPortalOpened?.()
  }

  /** `onPortalOpened` runs each time the billing portal opens from this dialog. */
  function showPaymentRecoveryDialog(onPortalOpened?: () => void) {
    if (!dialogStore.isDialogOpen(DIALOG_KEY)) reportShown('paused_dialog')
    const action = shownAction('paused_dialog')
    return dialogService.showLayoutDialog({
      key: DIALOG_KEY,
      component: SubscriptionPausedDialog,
      props: {
        canManage: canManageBilling.value,
        status: 'payment_failed',
        isUpdatingPayment: isUpdatingPayment.value,
        payInvoiceAmount: payInvoiceAmount.value,
        onClose: closePaymentRecoveryDialog,
        onUpdatePayment: () => updatePaymentFromDialog(action, onPortalOpened)
      },
      dialogComponentProps: {
        headless: true
      }
    })
  }

  return {
    showPaymentRecoveryDialog,
    updatePayment,
    reportShownWhile,
    isUpdatingPayment,
    payInvoiceAmount,
    paymentRecoveryLock,
    refreshCapabilities
  }
}
