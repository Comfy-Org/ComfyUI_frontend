import { assert } from '@/base/assert'

let providedEnsureSessionCookie: (() => Promise<void>) | undefined

export function provideEnsureSessionCookie(ensure: () => Promise<void>): void {
  providedEnsureSessionCookie = ensure
}

export function ensureSessionCookie(): Promise<void> {
  assert(
    providedEnsureSessionCookie,
    'authStore has not provided ensureSessionCookie',
  )
  return providedEnsureSessionCookie()
}
