import { fromPartial } from '@total-typescript/shoehorn'
import type { Auth, User } from 'firebase/auth'
import {
  initializeAuth,
  onAuthStateChanged,
  onIdTokenChanged,
} from 'firebase/auth'
import { vi } from 'vitest'

import { firebaseIdentity } from '@/platform/auth/firebaseIdentity'

export type IdentityObserver = (user: User | null) => void

/**
 * Silences the session client's construction-time port subscription: the spy
 * keeps the identity's lazy auth resolver from reaching `firebase/app`; the
 * suite's `firebase/auth` automock already silences `onAuthStateChanged`.
 * Call after the suite's `firebase/auth` stubs and before the first
 * `useWorkspaceAuthStore()`.
 */
export function stubAccountIdentityPort(): void {
  vi.spyOn(firebaseIdentity, 'onUserChanged').mockReturnValue(() => {})
}

/**
 * Lets the real `authStore` construct under a mocked `firebase/auth`: the
 * identity resolves a bare `Auth` double and neither listener ever fires.
 */
export function stubFirebaseAuthHarness() {
  vi.mocked(initializeAuth).mockReturnValue(fromPartial<Auth>({}))
  vi.mocked(onAuthStateChanged).mockReturnValue(() => {})
  vi.mocked(onIdTokenChanged).mockReturnValue(() => {})
}

/**
 * Fakes the auth-state registration behind the identity port: every observer
 * joins `observers` and is replayed with `currentUser()` on registration.
 * Firebase resolves persistence before its first emission, so 'microtask' is
 * the SDK's timing; 'sync' exists to prove what does not depend on it.
 */
export function replayIdentityPort(
  currentUser: () => User | null,
  deliver: 'microtask' | 'sync' = 'microtask',
) {
  const observers = new Set<IdentityObserver>()
  const register = (observer: IdentityObserver): (() => void) => {
    observers.add(observer)
    const replay = () => {
      if (observers.has(observer)) observer(currentUser())
    }
    if (deliver === 'sync') replay()
    else queueMicrotask(replay)
    return () => observers.delete(observer)
  }
  const emit = (user: User | null): void =>
    observers.forEach((observer) => observer(user))
  return { observers, register, emit }
}

/**
 * Signs a Firebase user in for the real `authStore`. As in the SDK, a plain
 * token read answers `cached-token`; a forced one mints, then announces it.
 */
export function signInFirebaseUser(mint: () => Promise<string>): void {
  const tokenObservers = new Set<IdentityObserver>()
  const user = fromPartial<User>({
    uid: 'firebase-user',
    getIdToken: async (forceRefresh?: boolean) => {
      if (!forceRefresh) return 'cached-token'
      const minted = await mint()
      tokenObservers.forEach((observer) => observer(user))
      return minted
    },
  })
  vi.mocked(onAuthStateChanged).mockImplementation((_auth, observer) => {
    if (typeof observer === 'function') observer(user)
    return () => {}
  })
  vi.mocked(onIdTokenChanged).mockImplementation((_auth, observer) => {
    if (typeof observer === 'function') tokenObservers.add(observer)
    return () => {}
  })
}
