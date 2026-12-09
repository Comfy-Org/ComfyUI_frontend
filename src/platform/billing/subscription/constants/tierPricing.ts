import { productLink } from '@/platform/links/productLink'
import type { BillingTierKey } from '@comfyorg/account-core/billing'
import type { SelfServeTierTerms } from '@comfyorg/account-ui/billing/catalog'
import {
  FREE_TIER_TERMS,
  TIER_CATALOG
} from '@comfyorg/account-ui/billing/catalog'
import type { SubscriptionTier as IngestSubscriptionTier } from '@comfyorg/ingest-types'

import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import type { components } from '@/types/comfyRegistryTypes'

export type { IngestSubscriptionTier }

export type RegistrySubscriptionTier = components['schemas']['SubscriptionTier']

export type TierKey = BillingTierKey

// Self-serve personal-plan tiers only. TEAM and ENTERPRISE are workspace-level
// and sales-managed respectively, and intentionally have no catalog key (see
// toTierKey/isSalesManagedTier below).
type CatalogTier = Exclude<RegistrySubscriptionTier, 'TEAM' | 'ENTERPRISE'>

const TIER_TO_KEY: Record<CatalogTier, TierKey> = {
  FREE: 'free',
  STANDARD: 'standard',
  CREATOR: 'creator',
  PRO: 'pro',
  FOUNDERS_EDITION: 'founder'
}

export const KEY_TO_TIER: Record<TierKey, RegistrySubscriptionTier> = {
  free: 'FREE',
  standard: 'STANDARD',
  creator: 'CREATOR',
  pro: 'PRO',
  founder: 'FOUNDERS_EDITION'
}

export type TierPricing = SelfServeTierTerms

export const TIER_PRICING: Record<
  Exclude<TierKey, 'free' | 'founder'>,
  TierPricing
> = TIER_CATALOG

const MONTHS_PER_YEAR = 12

// Annual plans grant the whole year up front (catalog `*-annual` credit_grant
// is 12x the monthly grant), so a yearly cycle shows the year's total.
export function amountForBillingCycle(
  monthlyAmount: number,
  isYearly: boolean
): number {
  return isYearly ? monthlyAmount * MONTHS_PER_YEAR : monthlyAmount
}

interface TierFeatures {
  customLoRAs: boolean
  maxMembers: number
  maxParallelJobs: number
  maxRuntimeMinutes: number
}

const toTierFeatures = (
  terms: Pick<
    SelfServeTierTerms,
    'loraUploads' | 'maxMembers' | 'maxParallelJobs' | 'maxRuntimeMinutes'
  >
): TierFeatures => ({
  customLoRAs: terms.loraUploads,
  maxMembers: terms.maxMembers,
  maxParallelJobs: terms.maxParallelJobs,
  maxRuntimeMinutes: terms.maxRuntimeMinutes
})

const FOUNDER_FEATURES: TierFeatures = {
  customLoRAs: false,
  maxMembers: 1,
  maxParallelJobs: 1,
  maxRuntimeMinutes: 30
}

const TIER_FEATURES: Record<TierKey, TierFeatures> = {
  free: toTierFeatures(FREE_TIER_TERMS),
  standard: toTierFeatures(TIER_CATALOG.standard),
  creator: toTierFeatures(TIER_CATALOG.creator),
  pro: toTierFeatures(TIER_CATALOG.pro),
  founder: FOUNDER_FEATURES
}

export const DEFAULT_TIER_KEY: TierKey = 'standard'

// Membership is tested rather than listing the exclusions, so a tier added to
// the ingest enum narrows to false and returns null instead of failing the
// build. Two details are load-bearing:
//   - `typeof`, because tier is unvalidated backend JSON and need not be a
//     string; hasOwnProperty coerces its argument to a property key, so
//     ['FREE'] would be accepted as FREE and a null toString would throw.
//   - own-property rather than `in`, which walks the prototype chain and would
//     return an inherited function for 'constructor' or 'toString'.
function isRegistrySubscriptionTier(tier: unknown): tier is CatalogTier {
  return (
    typeof tier === 'string' &&
    Object.prototype.hasOwnProperty.call(TIER_TO_KEY, tier)
  )
}

// Workspace-level tiers (TEAM, and any added later) map to no key in this
// personal plan catalog.
export function toTierKey(tier: IngestSubscriptionTier): TierKey | null {
  return isRegistrySubscriptionTier(tier) ? TIER_TO_KEY[tier] : null
}

// Enterprise plans are intentionally absent from the self-serve catalog, so a
// scheduled change to one cannot be resolved through `plans` and carries no
// tier to read. The slug is the only signal on that path; everywhere a tier
// exists, compare it to 'ENTERPRISE' directly.
export function isEnterprisePlanSlug(slug: string | null | undefined): boolean {
  return slug?.toLowerCase().startsWith('enterprise') === true
}

// A tier the frontend cannot map to its catalog and that is not one of the
// workspace-level tiers it knows about. Price and feature claims must never be
// borrowed for a plan we cannot identify (FE-1662 story 6).
export function isUnknownTier(
  tier: IngestSubscriptionTier | null | undefined
): boolean {
  if (tier == null || tier === 'TEAM' || tier === 'ENTERPRISE') return false
  return toTierKey(tier) === null
}

// Enterprise and unrecognized tiers share one presentation: no catalog price,
// benefits, or pricing surfaces. The server hides their lifecycle capabilities
// (billing-api hideLifecycleCapabilities); this helper only drives rendering.
// Where a sales conversation starts. Shared by the pricing table's footnote
// and the ended-plan Contact sales actions so the destination cannot drift.
export const ENTERPRISE_URL = productLink(
  'https://comfy.org/cloud/enterprise/',
  'contact_sales'
)

export function isSalesManagedTier(
  tier: IngestSubscriptionTier | null | undefined
): boolean {
  return tier === 'ENTERPRISE' || isUnknownTier(tier)
}

export function hasEndingNoticeStarted(
  startsAt: string | null | undefined,
  now: number = Date.now()
): boolean {
  if (!startsAt) return false
  const start = Date.parse(startsAt)
  return !Number.isNaN(start) && now >= start
}

export function isWithinEnterpriseEndingNotice(
  endDate: string | null | undefined,
  now: number = Date.now()
): boolean {
  if (!endDate) return false
  const end = Date.parse(endDate)
  return !Number.isNaN(end) && end - now <= 14 * 24 * 60 * 60 * 1000
}

// Includes the workspace-level TEAM, which toTierKey maps to null: a catalog
// key is not a usable test for "is on a paid plan".
export function hasActivePaidPlan(
  tier: IngestSubscriptionTier | null | undefined
): boolean {
  return tier != null && tier !== 'FREE'
}

const FOUNDER_MONTHLY_PRICE = 20
const FOUNDER_MONTHLY_CREDITS = 5461

export function getTierPrice(tierKey: TierKey, isYearly = false): number {
  if (tierKey === 'free') return 0
  if (tierKey === 'founder') return FOUNDER_MONTHLY_PRICE
  const pricing = TIER_PRICING[tierKey]
  return isYearly ? pricing.yearly : pricing.monthly
}

export function getTierCredits(tierKey: TierKey): number | null {
  if (tierKey === 'free')
    return useRemoteConfigStore().config.free_tier_credits ?? null
  if (tierKey === 'founder') return FOUNDER_MONTHLY_CREDITS
  return TIER_PRICING[tierKey]?.credits
}

export function getTierFeatures(tierKey: TierKey): TierFeatures {
  return TIER_FEATURES[tierKey]
}
