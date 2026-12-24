import type { RenewalInvoice } from '@comfyorg/billing-core'

/** The invoice's amount due in its own currency, or null when the currency cannot be formatted. */
export function formatInvoiceAmount(
  locale: string,
  invoice: Pick<RenewalInvoice, 'amount_due' | 'currency'>,
): string | null {
  let format: Intl.NumberFormat
  try {
    format = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: invoice.currency.toUpperCase(),
    })
  } catch {
    return null
  }
  const minorUnits = 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2)
  return format.format(invoice.amount_due / minorUnits)
}
