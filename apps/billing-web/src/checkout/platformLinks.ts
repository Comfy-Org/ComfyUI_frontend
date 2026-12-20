import type { BillingEntry } from '@comfyorg/billing-contract'

import { SB122_CLOUD_ORIGIN } from '@/config/billingPreview'
import { CLOUD_BASE_URL, PLATFORM_BASE_URL } from '@/config/env'

type PlansArrival = Pick<BillingEntry, 'teamCreditStopId' | 'correlationId'>

const sandbox = CLOUD_BASE_URL === SB122_CLOUD_ORIGIN

function platformLink(
  path: `/${string}`,
  params: Readonly<Record<string, string | undefined>>,
): string {
  const url = sandbox
    ? new URL(
        params.pricing ? '/' : '/?settings=plan-credits',
        SB122_CLOUD_ORIGIN,
      )
    : new URL(path, PLATFORM_BASE_URL)
  for (const [name, value] of Object.entries(params))
    if (value !== undefined) url.searchParams.set(name, value)
  return url.href
}

export function platformPlansUrl(
  arrival: PlansArrival | undefined,
  workspaceId: string | undefined,
  asksTeam = arrival?.teamCreditStopId !== undefined,
): string {
  return platformLink('/settings/billing/plans', {
    pricing: asksTeam ? 'team' : undefined,
    stop: asksTeam && !sandbox ? arrival?.teamCreditStopId : undefined,
    correlation_id: arrival?.correlationId,
    workspace: workspaceId,
  })
}

/** Platform's Billing page in the billed workspace. */
export function platformBillingUrl(workspaceId: string | undefined): string {
  return platformLink('/settings/billing', { workspace: workspaceId })
}
