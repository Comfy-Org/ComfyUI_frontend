import { watchDebounced } from '@vueuse/core'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { refreshRemoteConfig } from '@/platform/remoteConfig/refreshRemoteConfig'
import type { ComfyExtension } from '@/types/comfy'

const REMOTE_CONFIG_POLL_INTERVAL_MS = 10 * 60 * 1000

export const cloudRemoteConfigExtension: ComfyExtension = {
  name: 'Comfy.Cloud.RemoteConfig',

  setup: async () => {
    const { isLoggedIn } = useCurrentUser()
    const { canAccessSubscriptionFeatures } = useBillingContext()

    watchDebounced(
      [isLoggedIn, canAccessSubscriptionFeatures],
      () => {
        if (!isLoggedIn.value) return
        void refreshRemoteConfig()
      },
      { debounce: 256, immediate: true },
    )

    setInterval(
      () => void refreshRemoteConfig(),
      REMOTE_CONFIG_POLL_INTERVAL_MS,
    )
  },
}
