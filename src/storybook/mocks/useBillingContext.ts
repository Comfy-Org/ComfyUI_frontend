import { computed, ref } from 'vue'

import type { BillingContext } from '@/platform/billing/composables/types'

type Subscription = BillingContext['subscription']['value']

/** The billing state a story wants the stub to report. */
export interface BillingContextMockState {
  subscription: Subscription
  plans: BillingContext['plans']['value']
  canAccessSubscriptionFeatures: boolean
  isTeamPlan: boolean
  billingStatus: BillingContext['billingStatus']['value']
  subscriptionStatus: BillingContext['subscriptionStatus']['value']
  subscriptionState: BillingContext['subscriptionState']['value']
  renewalDate: string | null
  maxSeats: number | null
  occupiedSeats: number | null
}

const defaultState: BillingContextMockState = {
  subscription: null,
  plans: [],
  canAccessSubscriptionFeatures: false,
  isTeamPlan: false,
  billingStatus: null,
  subscriptionStatus: null,
  subscriptionState: null,
  renewalDate: null,
  maxSeats: null,
  occupiedSeats: null,
}

const state = ref<BillingContextMockState>({ ...defaultState })

/** Drives the stub from a story's `beforeEach`. */
export function setBillingContextMock(next: Partial<BillingContextMockState>) {
  state.value = { ...defaultState, ...next }
}

/**
 * Storybook mock for `useBillingContext`.
 *
 * The real facade lazily instantiates the legacy billing adapter, which
 * resolves the identity module's Firebase while remote config is unloaded and
 * throws in Storybook. This stub lets billing components — e.g.
 * UnifiedPricingTable, BillingStatusBanner — render without any network or
 * auth. It defaults to the unsubscribed state; call `setBillingContextMock` to
 * drive a specific one.
 *
 * Typed against `BillingContext` so the stub stays in lockstep with the real
 * composable's return shape: drifted or removed keys fail to compile.
 */
export function useBillingContext(): BillingContext {
  return {
    type: computed(() => 'workspace' as const),
    isInitialized: ref(true),
    subscription: computed(() => state.value.subscription),
    balance: computed(() => null),
    plans: computed(() => state.value.plans),
    currentPlanSlug: computed(() => null),
    teamCreditStops: computed(() => null),
    subscriptionPaymentRecovery: computed(() => null),
    statusPaymentRecovery: computed(() => null),
    currentTeamCreditStop: computed(() => null),
    maxSeats: computed(() => state.value.maxSeats),
    occupiedSeats: computed(() => state.value.occupiedSeats),
    isLoading: ref(false),
    error: ref<string | null>(null),
    balanceReadFailed: computed(() => false),
    canAccessSubscriptionFeatures: computed(
      () => state.value.canAccessSubscriptionFeatures,
    ),
    canRunWorkflows: computed(() => state.value.canAccessSubscriptionFeatures),
    showsSubscribeToRunPrompt: computed(
      () => !state.value.canAccessSubscriptionFeatures,
    ),
    isFreeTier: computed(() => false),
    isLegacyTeamPlan: computed(() => false),
    isTeamPlan: computed(() => state.value.isTeamPlan),
    billingStatus: computed(() => state.value.billingStatus),
    subscriptionStatus: computed(() => state.value.subscriptionStatus),
    subscriptionState: computed(() => state.value.subscriptionState),
    tier: computed(() => null),
    renewalDate: computed(() => state.value.renewalDate),
    renewalInvoice: computed(() => null),
    periodCreditGrant: computed(() => null),
    nextCreditRefillAt: computed(() => null),
    getMaxSeats: (tierKey: string) => ({ creator: 5, pro: 20 })[tierKey] ?? 1,
    initialize: async () => {},
    fetchStatus: async () => {},
    fetchBalance: async () => {},
    reconcileSubscriptionSuccess: async () => {},
    subscribe: async () => {},
    previewSubscribe: async () => null,
    manageSubscription: async () => ({ ok: true }),
    cancelSubscription: async () => undefined,
    resubscribe: async () => {},
    topup: async () => {},
    fetchPlans: async () => {},
    whenRoutingKnown: async () => true,
  }
}
