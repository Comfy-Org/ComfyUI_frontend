import { watch } from 'vue'

import {
  showCreditReceived,
  showDeployPayment,
} from '@/platform/billing/composables/starterRunPayment'
import { readOffer } from '@/platform/billing/composables/useStarterCredit'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'

export function useBuildStarterCredit() {
  const frame = usePlatformFrameStore()
  watch(
    () => frame.starterCredit,
    (credit) => {
      if (!credit) return
      const { userId, workspaceId, refusedDeployment, isCurrent } = credit
      const offer = readOffer({ deployment_trial: credit.offer }, workspaceId)
      if (!offer) return
      const reason = offer.state
      if (reason === 'active') {
        showCreditReceived({
          notice: { userId, offer, message: 'build_confirmation', reason },
          isCurrent,
        })
      } else if (refusedDeployment) {
        showDeployPayment({
          notice: { userId, offer, message: 'deploy_payment', reason },
          isCurrent,
          deploymentName: refusedDeployment,
        })
        frame.dismissRefused()
      }
    },
    { flush: 'sync' },
  )
}
