import { useRoute, useRouter } from 'vue-router'
import type { LocationQueryRaw } from 'vue-router'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'

import {
  capturePreservedQuery,
  clearPreservedQuery,
  hydratePreservedQuery,
  mergePreservedQueryIntoQuery,
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { useTelemetry } from '@comfyorg/telemetry'
import { paymentIntentSourceForAddCreditsClick } from '@/platform/billing/utils/paymentIntentSource'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useBillingDialogs } from '@/platform/billing/composables/useBillingDialogs'

const NAMESPACE = PRESERVED_QUERY_NAMESPACES.TOPUP
const OUT_OF_CREDITS = 'out_of_credits'

export function setOutOfCreditsTopUpResume(resume: boolean): void {
  if (resume)
    capturePreservedQuery(NAMESPACE, { topup: OUT_OF_CREDITS }, ['topup'])
  else clearPreservedQuery(NAMESPACE)
}

type TopUpLinkAction = 'none' | 'strip' | 'refuse' | 'open'

export function topUpLinkAction({
  param,
  workspaceLinkRefused,
}: {
  param: unknown
  workspaceLinkRefused: boolean
}): TopUpLinkAction {
  if (param === undefined) return 'none'
  if (typeof param !== 'string' || !param) return 'strip'
  return workspaceLinkRefused ? 'refuse' : 'open'
}

export function useTopUpUrlLoader() {
  const route = useRoute()
  const router = useRouter()
  const { showTopUpCreditsDialog } = useBillingDialogs()
  const { canTopUp, initialize } = useBillingCapabilities()
  const telemetry = useTelemetry()

  function stripParam(query: LocationQueryRaw) {
    const cleanQuery = { ...query }
    delete cleanQuery.topup
    router.replace({ query: cleanQuery }).catch((error) => {
      console.warn('[useTopUpUrlLoader] Failed to clean URL params:', error)
    })
    clearPreservedQuery(NAMESPACE)
  }

  function openIfAllowed(param: unknown) {
    if (!canTopUp.value) return

    if (param === OUT_OF_CREDITS) {
      void showTopUpCreditsDialog({ isInsufficientCredits: true })
      return
    }

    telemetry?.trackAddApiCreditButtonClicked({ source: 'deep_link' })
    void showTopUpCreditsDialog({
      source: paymentIntentSourceForAddCreditsClick('deep_link'),
    })
  }

  async function loadTopUpFromUrl({ workspaceLinkRefused = false } = {}) {
    hydratePreservedQuery(NAMESPACE)
    const query =
      mergePreservedQueryIntoQuery(NAMESPACE, route.query) ?? route.query
    const action = topUpLinkAction({
      param: query.topup,
      workspaceLinkRefused,
    })
    if (action === 'none') return
    if (action === 'open') await initialize()
    stripParam(query)
    if (action === 'refuse')
      useToast().info(t('workspace.deepLinkTopUpRefused'))
    if (action === 'open') openIfAllowed(query.topup)
  }

  return {
    loadTopUpFromUrl,
  }
}
