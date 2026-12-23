import type { PaymentRecoveryClickedMetadata } from '@comfyorg/telemetry/types'

export type PaymentRecoveryAction = PaymentRecoveryClickedMetadata['action']

interface PaymentRecoveryChoice {
  action: PaymentRecoveryAction
  variant: 'secondary' | 'inverted'
  labelKey: string
}

export function paymentRecoveryChoices({
  offersInvoice,
  updatePaymentLabelKey,
}: {
  offersInvoice: boolean
  updatePaymentLabelKey: string
}): PaymentRecoveryChoice[] {
  if (!offersInvoice)
    return [
      {
        action: 'update_payment',
        variant: 'inverted',
        labelKey: updatePaymentLabelKey,
      },
    ]
  return [
    {
      action: 'update_payment',
      variant: 'secondary',
      labelKey: updatePaymentLabelKey,
    },
    {
      action: 'pay_invoice',
      variant: 'inverted',
      labelKey: 'subscription.paymentRecovery.payInvoiceCta',
    },
  ]
}
