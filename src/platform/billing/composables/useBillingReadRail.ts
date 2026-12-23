import type {
  BillingEventsReadOptions,
  BillingResult,
  BillingStatusReadOptions,
  CapabilitiesReadOptions,
  CreditsReadOptions,
} from '@comfyorg/account-core/billing'
import type {
  BillingBalanceResponse,
  BillingCapabilitiesRead,
  BillingEventsResponse,
  BillingPlansResponse,
  BillingStatusResponse,
  SavedPaymentMethod,
} from '@comfyorg/billing-core'

import { useFeatureFlags } from '@/composables/useFeatureFlags'

export interface BillingReadRail {
  readStatus: (
    options?: BillingStatusReadOptions,
  ) => Promise<BillingResult<BillingStatusResponse>>
  readBalance: (
    options?: CreditsReadOptions,
  ) => Promise<BillingResult<BillingBalanceResponse>>
  readPlans: () => Promise<BillingResult<BillingPlansResponse>>
  readCapabilities: (
    options: CapabilitiesReadOptions,
  ) => Promise<BillingResult<BillingCapabilitiesRead>>
  readPaymentMethods: () => Promise<BillingResult<SavedPaymentMethod[]>>
  readEvents: (
    options?: BillingEventsReadOptions,
  ) => Promise<BillingResult<BillingEventsResponse>>
}

let useBillingSdkStore: () => BillingReadRail

export function provideBillingSdkStore(useStore: () => BillingReadRail): void {
  useBillingSdkStore = useStore
}

export function useBillingReadRail(): BillingReadRail | null {
  const { flags } = useFeatureFlags()
  return flags.billingSdkRailEnabled ? useBillingSdkStore() : null
}
