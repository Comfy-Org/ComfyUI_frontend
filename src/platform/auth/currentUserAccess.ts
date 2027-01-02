import type { AuthUserInfo } from '@comfyorg/api-client/authTypes'
import type { ComputedRef } from 'vue'

import { assert } from '@/base/assert'

interface CurrentUserAccess {
  readonly userEmail: ComputedRef<string | null | undefined>
  readonly isApiKeyLogin: ComputedRef<boolean>
  readonly isLoggedIn: ComputedRef<boolean>
  readonly resolvedUserInfo: ComputedRef<AuthUserInfo | null>
}

let providedUseCurrentUser: (() => CurrentUserAccess) | undefined

/** Called by `useCurrentUser` when it loads; returns a function that restores the previous provider. */
export function provideCurrentUser(
  useUser: () => CurrentUserAccess,
): () => void {
  const previous = providedUseCurrentUser
  providedUseCurrentUser = useUser
  return () => {
    providedUseCurrentUser = previous
  }
}

/** `useCurrentUser` for the modules `authStore` depends on, which cannot import it back. */
export function useCurrentUserAccess(): CurrentUserAccess {
  assert(providedUseCurrentUser, 'useCurrentUser has not provided itself')
  return providedUseCurrentUser()
}
