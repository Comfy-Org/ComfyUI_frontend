import { PromptExecutionError } from '@comfyorg/api-client/ComfyApi'
import { reportError } from '@comfyorg/telemetry/reportError'
import { withTimeout } from 'es-toolkit'
import { z } from 'zod'

import { safeLocalStorage } from '@/base/storage/safeStorage'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import StarterCreditReceived from '@/platform/billing/components/StarterCreditReceived.vue'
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
    reason: z.undefined().optional(),
    credits_locked: z.literal(false).optional(),
  }),
])

export function runPaymentScope() {
  if (!useFeatureFlags().flags.deploymentRunPayment) return
  return currentCreditScope()
}

interface CreditDialog {
  notice: CreditMessage
  isCurrent: () => boolean
  deploymentName?: string
}

const PAYMENT_KEY = 'deployment-run-payment'
const RECEIVED_KEY = 'starter-credit-received'

function closeCreditDialogs() {
  const dialogs = useDialogStore()
  dialogs.closeDialog({ key: PAYMENT_KEY })
  dialogs.closeDialog({ key: RECEIVED_KEY })
  return dialogs
}

function openPayment(props: CreditDialog) {
  const dialogs = closeCreditDialogs()
  const key = PAYMENT_KEY
  dialogs.showDialog({
    key,
    component: StarterRunPayment,
    props: { ...props, onClose: () => dialogs.closeDialog({ key }) },
    dialogComponentProps: { headless: true },
  })
}

export function showDeployPayment(
  props: CreditDialog & { deploymentName: string },
) {
  openPayment(props)
}

export function showCreditReceived({ notice, isCurrent }: CreditDialog) {
  const { workspace_id, offer_ref } = notice.offer
  const seen = JSON.stringify([
    'starterCreditReceived',
    notice.userId,
    workspace_id,
    offer_ref,
  ])
  if (safeLocalStorage.getItem(seen)) return
  const dialogs = closeCreditDialogs()
  const key = RECEIVED_KEY
  dialogs.showDialog({
    key,
    component: StarterCreditReceived,
    props: {
      notice,
      isCurrent,
      onClose: () => dialogs.closeDialog({ key }),
    },
    dialogComponentProps: {
      headless: true,
      onClose: () => {
        if (isCurrent()) safeLocalStorage.setItem(seen, '1')
      },
    },
  })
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
    !offer ||
    (offer.state !== 'expired' && offer.state !== 'exhausted')
  )
    return false
  const notice: CreditMessage = {
    userId: scope.userId,
    offer,
    message: 'run_payment',
    reason: offer.state,
  }
  recordCreditMessage(notice, 'refused')
  openPayment({ notice, isCurrent: () => scope.key === runPaymentScope()?.key })
  return true
}
