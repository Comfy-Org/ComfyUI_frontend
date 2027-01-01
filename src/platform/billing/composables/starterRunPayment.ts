import { PromptExecutionError } from '@comfyorg/api-client/ComfyApi'
import { reportError } from '@comfyorg/telemetry/reportError'
import { withTimeout } from 'es-toolkit'
import { z } from 'zod'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import StarterRunPayment from '@/platform/billing/components/StarterRunPayment.vue'
import {
  currentCreditScope,
  fetchStarterCredit,
  recordCreditMessage,
} from '@/platform/billing/composables/useStarterCredit'
import type { CreditMessage } from '@/platform/billing/composables/useStarterCredit'
import { useDialogStore } from '@/stores/dialogStore'

const refusal = z.union([
  z.object({
    type: z.literal('PAYMENT_REQUIRED'),
    reason: z.literal('no_funds'),
    credits_locked: z.literal(false).optional(),
  }),
  z.object({
    type: z.literal('FREE_TIER_EXHAUSTED'),
    reason: z.undefined(),
    credits_locked: z.literal(false).optional(),
  }),
])

export function runPaymentScope() {
  if (!useFeatureFlags().flags.deploymentRunPayment) return
  return currentCreditScope()
}

export async function showRunPayment(
  scope: ReturnType<typeof runPaymentScope>,
  error: unknown,
) {
  if (
    !scope ||
    !(error instanceof PromptExecutionError) ||
    error.status !== 402 ||
    !refusal.safeParse(error.response.error).success
  )
    return false
  if (scope.key !== runPaymentScope()?.key) return false
  const offer = await withTimeout(
    () => fetchStarterCredit(scope.workspaceId),
    1500,
  ).catch(() => {
    reportError(new Error('Deployment credit check timed out'), {
      surface: 'billing',
      errorType: 'error_loading_deployment_credit',
    })
    return undefined
  })
  if (
    scope.key !== runPaymentScope()?.key ||
    !offer?.amount_cents ||
    offer.remaining_cents !== 0 ||
    (offer.state !== 'expired' && offer.state !== 'exhausted')
  )
    return false
  const notice: CreditMessage = {
    userId: scope.userId,
    offer,
    message: 'run_payment',
    reason: offer.state,
  }
  const dialogs = useDialogStore()
  const key = 'deployment-run-payment'
  recordCreditMessage(notice, 'refused')
  dialogs.showDialog({
    key,
    component: StarterRunPayment,
    props: {
      notice,
      scopeKey: scope.key,
      amountCents: offer.amount_cents,
      onClose: () => dialogs.closeDialog({ key }),
    },
    dialogComponentProps: { headless: true },
  })
  return true
}
