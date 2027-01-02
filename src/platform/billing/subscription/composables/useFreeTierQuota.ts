import { defineStore, storeToRefs } from 'pinia'
import { computed, watch } from 'vue'

import { isCloud } from '@/platform/distribution/types'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import { useApp } from '@/scripts/appInstance'
import { graphCreditsBadges } from '@/systems/badgeSystem'

const useFreeTierQuotaStore = defineStore('freeTierQuota', () => {
  const remoteConfigStore = useRemoteConfigStore()
  const workspace = useWorkspaceIdentity()
  watch(
    () => workspace.activeWorkspaceId,
    (_, previous) => {
      if (previous !== null) remoteConfigStore.acceptFreeTierBalance(undefined)
    },
    { flush: 'sync' },
  )
  const available = computed(
    () => remoteConfigStore.config.free_tier_balance?.remaining ?? 0,
  )
  const maxAvailable = computed(
    () => remoteConfigStore.config.free_tier_balance?.allowance ?? 0,
  )
  const quotaEnabled = computed(() => isCloud && maxAvailable.value > 0)
  const hasInvalidNodes = computed(() => {
    const app = useApp()
    return app.isGraphReady && graphCreditsBadges(app.rootGraph).length > 0
  })
  const freeTierExecutionPermitted = computed(
    () => !hasInvalidNodes.value && quotaEnabled.value && available.value > 0,
  )

  return {
    available,
    freeTierExecutionPermitted,
    hasInvalidNodes,
    maxAvailable,
    quotaEnabled,
  }
})

export function useFreeTierQuota() {
  const store = useFreeTierQuotaStore()
  const {
    available,
    freeTierExecutionPermitted,
    hasInvalidNodes,
    maxAvailable,
    quotaEnabled,
  } = storeToRefs(store)
  return {
    available,
    freeTierExecutionPermitted,
    hasInvalidNodes,
    maxAvailable,
    quotaEnabled,
  }
}
