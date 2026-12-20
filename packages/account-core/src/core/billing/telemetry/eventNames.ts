import type { BillingTelemetryEventName } from './billingTelemetryEvent'

export const BILLING_TELEMETRY_EVENTS = {
  BILLING_SUBSCRIPTION_CHECKOUT_RECEIVED:
    'billing.subscription_checkout.checkout_received',
  BILLING_TOPUP_CHECKOUT_RECEIVED: 'billing.topup.checkout_received',
  BILLING_SUBSCRIPTION_CHECKOUT_REQUEST_SENT:
    'billing.subscription_checkout.request_sent',
  BILLING_TOPUP_REQUEST_SENT: 'billing.topup.request_sent',
  BILLING_SUBSCRIPTION_CHECKOUT_INTENT: 'billing.subscription_checkout.intent',
  BILLING_TOPUP_INTENT: 'billing.topup.intent',
  BILLING_SUBSCRIPTION_CHECKOUT_STARTED:
    'billing.subscription_checkout.started',
  BILLING_SUBSCRIPTION_CHECKOUT_SUCCEEDED:
    'billing.subscription_checkout.succeeded',
  BILLING_SUBSCRIPTION_CHECKOUT_FAILED: 'billing.subscription_checkout.failed',
  BILLING_SUBSCRIPTION_CHECKOUT_TIMEOUT:
    'billing.subscription_checkout.timeout',
  BILLING_OPERATION_STARTED: 'billing.operation.started',
  BILLING_CAPABILITY_READ_FAILED: 'billing.capability_read.failed',
  BILLING_OPERATION_SUCCEEDED: 'billing.operation.succeeded',
  BILLING_OPERATION_FAILED: 'billing.operation.failed',
  BILLING_OPERATION_TIMEOUT: 'billing.operation.timeout',
  BILLING_RESUBSCRIBE_STARTED: 'billing.resubscribe.started',
  BILLING_RESUBSCRIBE_SUCCEEDED: 'billing.resubscribe.succeeded',
  BILLING_RESUBSCRIBE_FAILED: 'billing.resubscribe.failed',
  BILLING_TOPUP_STARTED: 'billing.topup.started',
  BILLING_TOPUP_SUCCEEDED: 'billing.topup.succeeded',
  BILLING_TOPUP_FAILED: 'billing.topup.failed',
  BILLING_DOWNGRADE_TO_PERSONAL_STARTED:
    'billing.downgrade_to_personal.started',
  BILLING_DOWNGRADE_TO_PERSONAL_SUCCEEDED:
    'billing.downgrade_to_personal.succeeded',
  BILLING_DOWNGRADE_TO_PERSONAL_FAILED: 'billing.downgrade_to_personal.failed',
  BILLING_WEB_HANDOFF_OPENED: 'billing.web_handoff.opened',
  BILLING_ENTRY_PAYWALL_SHOWN: 'billing.entry.paywall_shown',
  BILLING_ENTRY_ADD_CREDITS_CLICKED: 'billing.entry.add_credits_clicked',
  BILLING_ENTRY_PRICING_LINK_REFUSED: 'billing.entry.pricing_link_refused',
  BILLING_CANCEL_INTENT: 'billing.cancel.intent',
  BILLING_CANCEL_ABANDONED: 'billing.cancel.abandoned',
  BILLING_CANCEL_FAILED: 'billing.cancel.failed',
  BILLING_PORTAL_OPENED: 'billing.portal.opened',
  BILLING_PORTAL_FAILED: 'billing.portal.failed',
  BILLING_PORTAL_RETURNED: 'billing.portal.returned',
  BILLING_AUTO_TOP_UP_CARD_VIEWED: 'billing.auto_top_up_card.viewed',
  BILLING_HELD_JOBS_VIEWED: 'billing.held_jobs.viewed',
  BILLING_HELD_JOBS_DISMISSED: 'billing.held_jobs.dismissed',
  BILLING_HELD_JOBS_TAB_OPENED: 'billing.held_jobs.tab_opened',
  BILLING_HELD_JOBS_RESUMED: 'billing.held_jobs.resumed',
  BILLING_HELD_JOBS_CANCELLED: 'billing.held_jobs.cancelled',
  BILLING_AUTO_TOP_UP_OFFER_VIEWED: 'billing.auto_top_up_offer.viewed',
  BILLING_AUTO_TOP_UP_OFFER_DECLINED: 'billing.auto_top_up_offer.declined',
  BILLING_PLATFORM_HANDOFF_OPENED: 'billing.platform_handoff.opened',
  BILLING_LOCAL_HANDOFF_LAUNCHED: 'billing.local_handoff.launched',
  BILLING_BUDGET_REFUSAL_VIEWED: 'billing.budget_refusal.viewed',
  BILLING_BUDGET_REFUSAL_OTHER_BUDGETS_EXPANDED:
    'billing.budget_refusal.other_budgets_expanded',
  BILLING_BUDGET_CHECK_UNAVAILABLE_VIEWED:
    'billing.budget_check_unavailable.viewed',
  BILLING_BUDGET_CHECK_UNAVAILABLE_RETRIED:
    'billing.budget_check_unavailable.retried',
} as const satisfies Record<string, BillingTelemetryEventName>
