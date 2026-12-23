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

export function isTopUpDeniedPastDue(denial: string | undefined): boolean {
  return denial === 'payment_past_due'
}
