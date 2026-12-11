import type { UseStorageOptions } from '@vueuse/core'
import { computed } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { isCloud } from '@/platform/distribution/types'
import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { accountScope } from '@/platform/workflow/persistence/base/accountScope'
import { agentStorage } from '@/platform/workflow/persistence/base/agentStorage'

export function useAccountScope() {
  const { resolvedUserInfo } = useCurrentUser()
  const workspace = isCloud ? useTeamWorkspaceStore() : null
  return computed(() =>
    accountScope(
      resolvedUserInfo.value?.id,
      workspace ? workspace.activeWorkspaceId : 'personal'
    )
  )
}

export function useAccountStorage<T>(
  key: (scope: string) => string,
  initial: T,
  options: UseStorageOptions<T> = {},
  scope = useAccountScope()
) {
  return useSafeLocalStorage(
    () => (scope.value === null ? '' : key(scope.value)),
    initial,
    {
      ...options,
      flush: 'sync',
      writeDefaults: false,
      listenToStorageChanges: false
    },
    agentStorage
  )
}
