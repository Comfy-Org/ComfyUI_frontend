import { computed } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { isCloud } from '@/platform/distribution/types'

export function useDeploymentSwitcherOffered() {
  const { isApiKeyLogin } = useCurrentUser()
  return computed(() => isCloud && !isApiKeyLogin.value)
}
