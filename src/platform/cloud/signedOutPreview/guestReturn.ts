import { createTimeoutSignal } from '@comfyorg/api-client/abortSignal'
import { zGetSignedOutShareResponse } from '@comfyorg/ingest-types/zod'
import { safeSessionStorage } from '@comfyorg/shared-frontend-utils/safeStorage'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { LocationQuery } from 'vue-router'

import { useCurrentUserAccess } from '@/platform/auth/currentUserAccess'
import { api } from '@/scripts/api'

const CAMPAIGN_KEY = 'Comfy.SignedOutPreview.Campaign'
const HUB_RETURN_USER_KEY = 'Comfy.SignedOutPreview.HubReturnUser'
const HUB_SHARE_ID = '4b74c301f4b2'
const PILOT_FIELDS = new Set([
  'pilot_id',
  'pilot_assignment_id',
  'pilot_arm',
  'pilot_device',
  'pilot_qa',
])

function campaignParams(query: LocationQuery): URLSearchParams {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (!key.startsWith('utm_') && !PILOT_FIELDS.has(key)) continue
    if (typeof value === 'string') params.set(key, value)
  }
  return params
}

export function captureGuestCampaign(shareId: string, query: LocationQuery) {
  const params = campaignParams(query)
  params.set('share', shareId)
  safeSessionStorage.setItem(CAMPAIGN_KEY, params.toString())
}

export function guestCampaign(shareId: string): URLSearchParams {
  const stored = new URLSearchParams(
    safeSessionStorage.getItem(CAMPAIGN_KEY) ?? '',
  )
  if (stored.get('share') !== shareId) return new URLSearchParams()
  return campaignParams(Object.fromEntries(stored))
}

export function clearGuestCampaign() {
  safeSessionStorage.removeItem(CAMPAIGN_KEY)
}

function lookupFailed(error: unknown): false {
  reportError(error, {
    surface: 'platform',
    errorType: 'hub_return_lookup_failed',
  })
  return false
}

async function isHubShareListed(): Promise<boolean> {
  try {
    const response = await fetch(
      api.apiURL(`/signed_out/shares/${HUB_SHARE_ID}`),
      {
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal: createTimeoutSignal(10_000),
      },
    )
    if (response.status === 404) return false
    if (!response.ok)
      return lookupFailed(new Error(`Share lookup returned ${response.status}`))
    const result = zGetSignedOutShareResponse
      .pick({ share_id: true, listed: true })
      .safeParse(await response.json())
    if (!result.success) return lookupFailed(result.error)
    return result.data.listed && result.data.share_id === HUB_SHARE_ID
  } catch (error) {
    return lookupFailed(error)
  }
}

export async function canReturnFromHub(
  query: LocationQuery,
  destination: string,
): Promise<boolean> {
  if (
    query.hub_signup !== '1' ||
    query.pilot_id !== 'seedance' ||
    query.pilot_arm !== 'hub' ||
    typeof query.previousFullPath !== 'string' ||
    destination !== `/?share=${HUB_SHARE_ID}`
  )
    return false
  return isHubShareListed()
}

export function rememberHubReturn(newUserId: string) {
  safeSessionStorage.setItem(HUB_RETURN_USER_KEY, newUserId)
}

export function takeHubReturn(shareId: string): boolean {
  if (shareId !== HUB_SHARE_ID) return false
  const userId = safeSessionStorage.getItem(HUB_RETURN_USER_KEY)
  if (!userId) return false
  const removed = safeSessionStorage.remove(HUB_RETURN_USER_KEY)
  return (
    removed.ok && useCurrentUserAccess().resolvedUserInfo.value?.id === userId
  )
}
