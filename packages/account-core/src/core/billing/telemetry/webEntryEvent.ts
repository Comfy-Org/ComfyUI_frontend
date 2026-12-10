import type { HostedBillingIntent, PaymentIntentSource } from './vocabulary'

export type WebEntryProduct = 'comfyui' | 'platform' | 'workshop' | 'models'

export type WebEntryErrorCode =
  | 'UNSUPPORTED_VERSION'
  | 'UNKNOWN_INTENT'
  | 'UNKNOWN_PRODUCT'
  | 'UNKNOWN_RETURN_TARGET'
  | 'INVALID_AMOUNT'
  | 'INVALID_AUTO_TOP_UP'
  | 'INVALID_PLAN'
  | 'INVALID_CORRELATION_ID'
  | 'INVALID_WORKSPACE_ID'
  | 'INVALID_TEAM_CREDIT_STOP_ID'
  | 'INVALID_PROMOTION_CODE'
  | 'INVALID_OPERATION_ID'
  | 'INVALID_PURCHASE_ID'

export type WebEntryBounceReason =
  | 'pricing_link'
  | 'planless_checkout'
  | 'return_target_rewritten'

export type WebEntryBounceTarget =
  | 'comfyui_workspace'
  | 'comfyui_credits'
  | 'platform_account'
  | 'platform_billing'
  | 'pricing_table'

export type WebEntryBillingEvent = {
  operation: 'web_entry'
  outcome: 'pending'
} & (
  | {
      stage: 'received'
      intent: HostedBillingIntent
      product: WebEntryProduct
      has_plan: boolean
      payment_intent_source?: PaymentIntentSource
      correlation_id?: string
    }
  | { stage: 'rejected'; error_code: WebEntryErrorCode }
  | {
      stage: 'bounced'
      reason: WebEntryBounceReason
      to: WebEntryBounceTarget
    }
)
