export const BILLING_CONTRACT_VERSION = 'v1'

export const BILLING_INTENTS = [
  'pricing',
  'checkout',
  'top-up',
  'subscription',
  'payment-methods',
  'invoices',
  'result',
] as const

export type BillingIntent = (typeof BILLING_INTENTS)[number]

export function isBillingIntent(
  value: string | null | undefined,
): value is BillingIntent {
  return BILLING_INTENTS.some((intent) => intent === value)
}

export function billingIntentPath(intent: BillingIntent): string {
  return `/${BILLING_CONTRACT_VERSION}/${intent}`
}

export const BILLING_PRODUCTS = [
  'comfyui',
  'platform',
  'workshop',
  'models',
] as const

export type BillingProduct = (typeof BILLING_PRODUCTS)[number]

export function isBillingProduct(
  value: string | null | undefined,
): value is BillingProduct {
  return BILLING_PRODUCTS.some((product) => product === value)
}

export const BILLING_SOURCES = [
  'subscription_required',
  'out_of_credits',
  'top_up_blocked',
  'deep_link',
  'subscribe_to_run',
  'subscribe_now_button',
  'upgrade_to_add_credits',
  'settings_billing_panel',
  'avatar_menu_plans',
  'team_members_panel',
  'invite_member_upsell',
  'upload_model_upgrade',
  'team_upgrade_resume',
  'free_tier_quota',
  'agent_paywall',
] as const

export type BillingSource = (typeof BILLING_SOURCES)[number]

export function isBillingSource(
  value: string | null | undefined,
): value is BillingSource {
  return BILLING_SOURCES.some((source) => source === value)
}

export type BillingEnvironment = 'production' | 'staging' | 'test'
