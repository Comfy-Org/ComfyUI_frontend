import type { ComputedRef } from 'vue'

import type { AuthUserInfo } from '@comfyorg/api-client/authTypes'

import { assert } from '@/base/assert'

interface CurrentUserAccess {
  readonly userEmail: ComputedRef<string | null | undefined>
  readonly isApiKeyLogin: ComputedRef<boolean>
  readonly isLoggedIn: ComputedRef<boolean>
  readonly resolvedUserInfo: ComputedRef<AuthUserInfo | null>
}

let providedUseCurrentUser: (() => CurrentUserAccess) | undefined

export function provideCurrentUser(useUser: () => CurrentUserAccess): void {
  providedUseCurrentUser = useUser
}

export function useCurrentUserAccess(): CurrentUserAccess {
  assert(providedUseCurrentUser, 'useCurrentUser has not provided itself')
  return providedUseCurrentUser()
}
