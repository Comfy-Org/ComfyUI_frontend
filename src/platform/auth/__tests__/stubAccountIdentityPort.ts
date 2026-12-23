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

export function stubAccountIdentityPort(): void {
  vi.spyOn(firebaseIdentity, 'onUserChanged').mockReturnValue(() => {})
}

export function stubFirebaseAuthHarness() {
  vi.mocked(initializeAuth).mockReturnValue(fromPartial<Auth>({}))
  vi.mocked(onAuthStateChanged).mockReturnValue(() => {})
  vi.mocked(onIdTokenChanged).mockReturnValue(() => {})
}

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
