import { productLink } from '@/platform/links/productLink'
import type { BillingTierKey } from '@comfyorg/account-core/billing'
import { TIER_CATALOG } from '@comfyorg/account-ui/billing/catalog'
import type { SubscriptionTier as IngestSubscriptionTier } from '@comfyorg/ingest-types'

import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import type { components } from '@/types/comfyRegistryTypes'

export type { IngestSubscriptionTier }

export type RegistrySubscriptionTier = components['schemas']['SubscriptionTier']

export type TierKey = BillingTierKey

type CatalogTier = Exclude<RegistrySubscriptionTier, 'TEAM' | 'ENTERPRISE'>

const TIER_TO_KEY: Record<CatalogTier, TierKey> = {
  FREE: 'free',
  STANDARD: 'standard',
  CREATOR: 'creator',
  PRO: 'pro',
  FOUNDERS_EDITION: 'founder',
}

export const KEY_TO_TIER: Record<TierKey, RegistrySubscriptionTier> = {
  free: 'FREE',
  standard: 'STANDARD',
  creator: 'CREATOR',
  pro: 'PRO',
  founder: 'FOUNDERS_EDITION',
}

export interface TierPricing {
  monthly: number
  yearly: number
  credits: number
  videoEstimate: number
}

export const TIER_PRICING: Record<
  Exclude<TierKey, 'free' | 'founder'>,
  TierPricing
> = {
  standard: { ...TIER_CATALOG.standard, videoEstimate: 380 },
  creator: { ...TIER_CATALOG.creator, videoEstimate: 670 },
  pro: { ...TIER_CATALOG.pro, videoEstimate: 1915 },
}

const MONTHS_PER_YEAR = 12

export function amountForBillingCycle(
  monthlyAmount: number,
  isYearly: boolean,
): number {
  return isYearly ? monthlyAmount * MONTHS_PER_YEAR : monthlyAmount
}

interface TierFeatures {
  customLoRAs: boolean
  maxMembers: number
}

const TIER_FEATURES: Record<TierKey, TierFeatures> = {
  free: { customLoRAs: false, maxMembers: 1 },
  standard: { customLoRAs: false, maxMembers: 1 },
  creator: { customLoRAs: true, maxMembers: 5 },
  pro: { customLoRAs: true, maxMembers: 20 },
  founder: { customLoRAs: false, maxMembers: 1 },
}

export const DEFAULT_TIER_KEY: TierKey = 'standard'

function isRegistrySubscriptionTier(tier: unknown): tier is CatalogTier {
  return (
    typeof tier === 'string' &&
    Object.prototype.hasOwnProperty.call(TIER_TO_KEY, tier)
  )
}

export function toTierKey(tier: IngestSubscriptionTier): TierKey | null {
  return isRegistrySubscriptionTier(tier) ? TIER_TO_KEY[tier] : null
}

export function isEnterprisePlanSlug(slug: string | null | undefined): boolean {
  return slug?.toLowerCase().startsWith('enterprise') === true
}

export function isUnknownTier(
  tier: IngestSubscriptionTier | null | undefined,
): boolean {
  if (tier == null || tier === 'TEAM' || tier === 'ENTERPRISE') return false
  return toTierKey(tier) === null
}

export const ENTERPRISE_URL = productLink(
  'https://comfy.org/cloud/enterprise/',
  'contact_sales',
)

export function isSalesManagedTier(
  tier: IngestSubscriptionTier | null | undefined,
): boolean {
  return tier === 'ENTERPRISE' || isUnknownTier(tier)
}

export function hasEndingNoticeStarted(
  startsAt: string | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!startsAt) return false
  const start = Date.parse(startsAt)
  return !Number.isNaN(start) && now >= start
}

export function isWithinEnterpriseEndingNotice(
  endDate: string | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!endDate) return false
  const end = Date.parse(endDate)
  return !Number.isNaN(end) && end - now <= 14 * 24 * 60 * 60 * 1000
}

export function hasActivePaidPlan(
  tier: IngestSubscriptionTier | null | undefined,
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
