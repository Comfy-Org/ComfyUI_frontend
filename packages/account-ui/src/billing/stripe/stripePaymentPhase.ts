import type { StripeAddressElementChangeEvent } from '@stripe/stripe-js'

export type BillingAddressChange =
  | StripeAddressElementChangeEvent['value']['address']
  | undefined

export type StripeElementKind = 'payment' | 'address'
export type StripeElementPhase = 'init' | 'mount' | 'update'
export type StripeSubmitPhase = 'validation' | 'token_creation'

export type StripePaymentPhase =
  | { phase: 'payment_element_ready'; element: StripeElementKind }
  | {
      phase: 'payment_element_failed'
      element: StripeElementKind
      element_phase: StripeElementPhase
      error_code?: string
    }
  | { phase: 'payment_submit_attempted' }
  | {
      phase: 'payment_submit_failed'
      submit_phase: StripeSubmitPhase
      error_code?: string
    }

export interface StripePaymentCopy {
  readonly paymentMethod: string
  readonly methodChoice: string
  readonly billingAddress: string
  readonly updateAddress?: string
  readonly alipayRenewalNote: string
  readonly unavailable: string
  readonly genericError: string
}
