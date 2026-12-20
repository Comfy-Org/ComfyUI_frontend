import { createSharedComposable } from '@vueuse/core'
import { computed, watch } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import {
  scanPartnerNodesInGraph,
  usePartnerNodesInGraph,
} from '@/composables/node/usePartnerNodesInGraph'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { firebaseIdentity } from '@/platform/auth/firebaseIdentity'
import { isCloud } from '@/platform/distribution/types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'

import type { PartnerNodeInfo } from '@/composables/node/usePartnerNodesInGraph'

type PartnerRunGate = 'sign-in' | 'none'
type ApiKeyAuthStore = ReturnType<typeof useApiKeyAuthStore>

function reportGateBlocked(
  trigger: 'run-button' | 'auto-queue',
  partnerNodes: PartnerNodeInfo[],
  apiKeyStore: ApiKeyAuthStore,
) {
  const hasFirebaseSession = firebaseIdentity.currentUser() !== null
  const hasStoredApiKey = Boolean(apiKeyStore.getApiKey())
  reportError(new Error(`Partner run gate blocked ${trigger}`), {
    surface: 'billing',
    errorType: 'partner_run_gate_blocked',
    level: 'warning',
    sentryMode:
      hasFirebaseSession || hasStoredApiKey ? 'once_per_page' : 'never',
    tags: {
      trigger,
      hasFirebaseSession,
      hasStoredApiKey,
      partnerNodeCount: partnerNodes.length,
    },
    context: { partnerNodeTypes: partnerNodes.map((n) => n.nodeName) },
  })
}

function isAuthResolving(apiKeyStore: ApiKeyAuthStore): boolean {
  return (
    !useAuthStore().isInitialized ||
    (Boolean(apiKeyStore.getApiKey()) && !apiKeyStore.isAuthenticated)
  )
}

export function partnerRunGateBlocksAutoQueue(): boolean {
  if (isCloud) return false
  if (!useFeatureFlags().flags.partnerRunGateEnabled) return false
  const apiKeyStore = useApiKeyAuthStore()
  if (isAuthResolving(apiKeyStore)) return false
  const { isLoggedIn } = useCurrentUser()
  if (isLoggedIn.value) return false
  const partnerNodes = scanPartnerNodesInGraph()
  if (partnerNodes.length === 0) return false
  reportGateBlocked('auto-queue', partnerNodes, apiKeyStore)
  return true
}

export const usePartnerNodesRunGate = createSharedComposable(() => {
  if (isCloud) {
    return {
      gate: computed<PartnerRunGate>(() => 'none'),
      partnerNodes: computed<PartnerNodeInfo[]>(() => []),
    }
  }

  const { partnerNodes, hasPartnerNodes } = usePartnerNodesInGraph()
  const { isLoggedIn } = useCurrentUser()
  const { flags } = useFeatureFlags()
  const apiKeyStore = useApiKeyAuthStore()

  const gate = computed<PartnerRunGate>(() =>
    flags.partnerRunGateEnabled &&
    !isAuthResolving(apiKeyStore) &&
    hasPartnerNodes.value &&
    !isLoggedIn.value
      ? 'sign-in'
      : 'none',
  )

  watch(
    gate,
    (value) => {
      if (value !== 'sign-in') return
      reportGateBlocked('run-button', partnerNodes.value, apiKeyStore)
    },
    { immediate: true },
  )

  return { gate, partnerNodes }
})
