import { describe, expect, it } from 'vitest'

import { formatInvoiceAmount } from '@/platform/billing/utils/invoiceAmount'

describe('formatInvoiceAmount', () => {
  it.for([
    { amount_due: 10000, currency: 'usd', expected: '$100.00' },
    { amount_due: 66550, currency: 'usd', expected: '$665.50' },
    { amount_due: 1500, currency: 'jpy', expected: '¥1,500' },
    { amount_due: 2000, currency: 'EUR', expected: '€20.00' },
  ])(
    'formats $amount_due $currency in the currency’s minor units as $expected',
    ({ amount_due, currency, expected }) => {
      expect(formatInvoiceAmount('en-US', { amount_due, currency })).toBe(
        expected,
      )
    },
  )

  it('gives no amount for a currency Intl cannot format', () => {
    expect(
      formatInvoiceAmount('en-US', { amount_due: 100, currency: 'not-a-code' }),
    ).toBeNull()
  })
})
