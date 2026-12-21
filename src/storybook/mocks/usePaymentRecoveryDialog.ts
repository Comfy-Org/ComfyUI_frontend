import { computed } from 'vue'

/** Storybook mock for `usePaymentRecoveryDialog`: no payment is past due. */
export function usePaymentRecoveryDialog() {
  return {
    isUpdatingPayment: computed(() => false),
    paymentRecoveryLock: computed(() => null),
    payInvoiceAmount: computed(() => null),
    updatePayment: async () => undefined,
    reportShownWhile: () => undefined,
    showPlanChangeRecoveryDialog: () => undefined,
    refreshCapabilities: () => undefined,
    showPaymentRecoveryDialog: () => undefined,
  }
}

/** No story has a past-due account. */
export function isTopUpDeniedPastDue(): boolean {
  return false
}
