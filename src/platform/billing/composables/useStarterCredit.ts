import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { z } from 'zod'

import { safeLocalStorage } from '@/base/storage/safeStorage'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { billingApi } from '@/platform/billing/api/billingApi'
import { isCloud } from '@/platform/distribution/types'
import { loadedReleaseId } from '@/platform/workspace/loadedRelease'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'

const offerSchema = z.object({
  workspace_id: z.string().min(1),
  offer_ref: z.string().regex(/^\S{1,256}$/),
  state: z.enum(['active', 'exhausted', 'expired']),
  scope: z.enum(['dev_platform', 'shared']),
  amount_cents: z.literal(1000).optional(),
  remaining_cents: z.number().finite().nonnegative().optional(),
  expires_at: z.string().datetime({ offset: true }).optional(),
  low_credit: z.boolean().optional(),
})

export type StarterCredit = z.infer<typeof offerSchema>
export type CreditMessage = {
  userId: string
  offer: StarterCredit
  message: 'low_banner' | 'ended_banner' | 'run_payment'
  reason: 'low' | 'expired' | 'exhausted'
}

export function currentCreditScope() {
  if (!isCloud || !loadedReleaseId()) return
  const identity = useWorkspaceIdentity()
  const userId = useAuthStore().userId
  const workspaceId = identity.activeWorkspaceId
  if (!userId || !workspaceId) return
  const key = JSON.stringify([
    userId,
    workspaceId,
    loadedReleaseId(),
    identity.identityGeneration,
    identity.workspaceTransitionGeneration,
  ])
  return { userId, workspaceId, key }
}

export function readOffer(body: unknown, workspaceId: string) {
  const parsed = z.object({ deployment_trial: offerSchema }).safeParse(body)
  if (!parsed.success) return
  const offer = parsed.data.deployment_trial
  if (offer.workspace_id === workspaceId) return offer
  reportError(new Error('Stale deployment credit'), {
    errorType: 'error_reading_stale_deployment_credit',
  })
}

export async function fetchStarterCredit(workspaceId: string) {
  try {
    return readOffer(await billingApi.getBillingStatus(), workspaceId)
  } catch {
    reportError(new Error('Deployment credit unavailable'), {
      errorType: 'error_loading_deployment_credit',
    })
  }
}

const names = {
  eligible: 'platform:free_deploys_message_qualified',
  shown: 'platform:free_deploys_message_shown',
  clicked: 'platform:free_deploys_message_clicked',
  dismissed: 'platform:free_deploys_message_dismissed',
} as const

export function recordCreditMessage(
  { userId, offer, message, reason }: CreditMessage,
  stage: keyof typeof names,
  destination?: 'plans' | 'top_up',
) {
  const { workspace_id, offer_ref } = offer
  const event_id = [
    workspace_id,
    offer_ref,
    'cloud_editor',
    message,
    reason,
    stage,
    destination ?? '',
  ].join(':')
  const key = JSON.stringify(['creditMessage', userId, event_id])
  if (safeLocalStorage.getItem(key)) return
  const telemetry = useTelemetry()
  if (!telemetry) return
  telemetry.trackCustomDeploymentEvent({
    name: names[stage],
    properties: {
      workspace_id,
      offer_ref,
      surface: 'cloud_editor',
      message,
      reason,
      stage,
      event_id,
      timestamp: new Date().toISOString(),
      ...(destination && { destination }),
    },
  })
  safeLocalStorage.setItem(key, '1')
}
