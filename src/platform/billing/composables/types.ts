import type {
  PeriodCreditGrant,
  SubscriptionPaymentRecovery,
  SubscriptionState,
} from '@comfyorg/ingest-types'
import type { ComputedRef, Ref } from 'vue'

import type { TeamPlanSelection } from '@/platform/billing/subscription/constants/teamPlanCreditStops'
import type { TierKey } from '@/platform/billing/subscription/constants/tierPricing'
import type { BillingCycle } from '@/platform/billing/subscription/utils/subscriptionTierRank'
import type { PaymentIntentSource } from '@comfyorg/telemetry/types'
import type { SettledSubscribeResponse } from '@/platform/billing/sdk/subscriptionOperationView'
import type {
  BillingStatus,
  BillingSubscriptionStatus,
  CreateTopupResponse,
  Plan,
  PreviewSubscribeOptions,
  PreviewSubscribeResponse,
  RenewalInvoice,
  ScheduledPlanChange,
  SubscribeOptions,
  SubscribeResponse,
  SubscriptionDuration,
  SubscriptionTier,
  TeamCreditStops,
  TeamCreditStopSummary,
} from '@comfyorg/billing-core'

export type BillingType = 'workspace' | 'unknown'

export type CheckoutTierKey = Exclude<TierKey, 'free' | 'founder'>

export type SubscriptionCheckoutSelection =
  | {
      planMode: 'personal'
      tierKey: CheckoutTierKey
      billingCycle: BillingCycle
    }
  | {
      planMode: 'team'
      stop: TeamPlanSelection
      billingCycle: BillingCycle
      isChange?: boolean
    }

export interface SubscriptionDialogOptions {
  reason?: PaymentIntentSource
  paymentIntentSource?: PaymentIntentSource
  /**
   * Forces the unified pricing dialog to open on a specific plan tab,
   * overriding the workspace-derived default (e.g. an "Upgrade to Team" CTA
   * always lands on the team tab even from a personal workspace).
   */
  planMode?: 'personal' | 'team'
  /** Starts checkout in workspace billing dialogs; legacy billing stays table-only. */
  initialCheckout?: SubscriptionCheckoutSelection
  /** The refused account holds credits, so the dialog says why they did not help. */
  creditsLocked?: boolean
  /** Server `error.type` of the refused run, reported with the paywall opening. */
  refusalType?: string
  /** A failed checkout is being restored: the in-app table reopens, unless the new billing UX hands every entry to the platform Plans page. */
  resumingCheckout?: boolean
  /** A run was refused without a click, so a dialog explains why and links to the Plans page. */
  runRefused?: boolean
  /** The refused run's free allowance was withheld because the session did not sign in with Google. */
  googleSignInRequired?: boolean
  /** Opened on page load, so the Plans page replaces this tab. */
  sameTab?: boolean
}

export type TopUpCreditsDialogOptions = {
  isInsufficientCredits?: boolean
  source?: PaymentIntentSource
}

export interface DowngradeToPersonalResult {
  preview: PreviewSubscribeResponse
  response: SettledSubscribeResponse
}

export interface SubscriptionInfo {
  isActive: boolean
  tier: SubscriptionTier | null
  duration: SubscriptionDuration | null
  planSlug: string | null
  scheduledChange: ScheduledPlanChange | null
  renewalDate: string | null
  endDate: string | null
  endedAt?: string | null
  isCancelled: boolean
  hasFunds: boolean
  agentHasFunds: boolean
  agentScopedHasFunds?: boolean
  agentScopedHasFundsAuthoritative?: boolean
}

export interface BalanceInfo {
  amountMicros: number
  currency: string
  effectiveBalanceMicros?: number
  effectiveBalanceAuthoritative?: boolean
  pendingChargesCents?: number
  prepaidBalanceMicros?: number
  cloudCreditBalanceMicros?: number
  cloudCreditDisplayBalanceCents?: number
  suggestedTopupAmountCents?: number | null
  minTopupCents?: number
  minTopupCredits?: number
  maxTopupCents?: number
  maxTopupCredits?: number
  lowBalance?: boolean
  /**
   * Served `scoped_balance_cents.agent`: what is left of the Agent's own pot
   * (free allowance and Agent promo credit), in cents. Not part of any total
   * above. Absent when the pot was never held or the server omits the field.
   */
  agentScopedBalanceCents?: number
}

export type BillingPortalOutcome =
  | { ok: true }
  | {
      ok: false
      reason: 'routing_unavailable' | 'blocked' | 'missing_url' | 'failed'
    }

export interface BillingStatusReadOptions {
  fresh?: boolean
}

export interface BillingActions {
  initialize: () => Promise<void>
  fetchStatus: (options?: BillingStatusReadOptions) => Promise<void>
  fetchStatusFresh?: (options?: BillingStatusReadOptions) => Promise<boolean>
  fetchBalance: (options?: BillingStatusReadOptions) => Promise<void>
  subscribe: (
    planSlug: string,
    options?: SubscribeOptions,
  ) => Promise<SubscribeResponse | void>
  previewSubscribe: (
    planSlug: string,
    options?: PreviewSubscribeOptions,
  ) => Promise<PreviewSubscribeResponse | null>
  manageSubscription: () => Promise<BillingPortalOutcome>
  cancelSubscription: (isScopeCurrent?: () => boolean) => Promise<void>
  resubscribe: (options?: {
    source?: 'pricing_dialog' | 'settings_billing_panel'
  }) => Promise<void>
  topup: (amountCents: number) => Promise<CreateTopupResponse | void>
  fetchPlans: () => Promise<void>
}

export interface BillingState {
  isInitialized: Ref<boolean>
  subscription: ComputedRef<SubscriptionInfo | null>
  balance: ComputedRef<BalanceInfo | null>
  plans: ComputedRef<Plan[]>
  currentPlanSlug: ComputedRef<string | null>
  teamCreditStops: ComputedRef<TeamCreditStops | null>
  subscriptionPaymentRecovery: ComputedRef<SubscriptionPaymentRecovery | null>
  statusPaymentRecovery: ComputedRef<SubscriptionPaymentRecovery | null>
  currentTeamCreditStop: ComputedRef<TeamCreditStopSummary | null>
  maxSeats: ComputedRef<number | null>
  occupiedSeats: ComputedRef<number | null>
  isLoading: Ref<boolean>
  error: Ref<string | null>
  balanceReadFailed: ComputedRef<boolean>
  canAccessSubscriptionFeatures: ComputedRef<boolean>
  isFreeTier: ComputedRef<boolean>
  billingStatus: ComputedRef<BillingStatus | null>
  subscriptionStatus: ComputedRef<BillingSubscriptionStatus | null>
  subscriptionState: ComputedRef<SubscriptionState | null>
  tier: ComputedRef<SubscriptionTier | null>
  renewalDate: ComputedRef<string | null>
  renewalInvoice: ComputedRef<RenewalInvoice | null>
  periodCreditGrant: ComputedRef<PeriodCreditGrant | null>
  nextCreditRefillAt: ComputedRef<string | null>
}

export interface BillingContext extends BillingState, BillingActions {
  type: ComputedRef<BillingType>
  reconcileSubscriptionSuccess: () => Promise<void>
  whenRoutingKnown: () => Promise<boolean>
  isLegacyTeamPlan: ComputedRef<boolean>
  isTeamPlan: ComputedRef<boolean>
  getMaxSeats: (tierKey: TierKey) => number
  canRunWorkflows: ComputedRef<boolean>
  showsSubscribeToRunPrompt: ComputedRef<boolean>
}
