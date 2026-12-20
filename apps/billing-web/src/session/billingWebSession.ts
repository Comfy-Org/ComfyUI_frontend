import type { User } from 'firebase/auth'
import { computed, shallowRef } from 'vue'

import type {
  SessionClient,
  SessionSnapshot,
} from '@comfyorg/account-core/session'
import { createSessionClient } from '@comfyorg/account-core/session'
import {
  createLazyIdentity,
  createUnavailableIdentity,
} from '@comfyorg/account-core/lazyIdentity'

import { CLOUD_BASE_URL } from '@/config/env'
import { resolveBillingWebIdentity } from '@/config/firebase'

const STORAGE_KEY = 'comfy.billing-web.session.v1'

const bestEffortSessionStorage = {
  read(): string | null {
    try {
      return globalThis.sessionStorage.getItem(STORAGE_KEY)
    } catch {
      return null
    }
  },
  write(value: string): void {
    try {
      globalThis.sessionStorage.setItem(STORAGE_KEY, value)
    } catch {}
  },
  clear(): void {
    try {
      globalThis.sessionStorage.removeItem(STORAGE_KEY)
    } catch {}
  },
}

const billingWebSessionIdentity = createLazyIdentity<User>(async () => {
  const identity = await resolveBillingWebIdentity()
  return identity ?? createUnavailableIdentity<User>()
})

let client: SessionClient<User> | undefined

export function billingWebSessionClient(): SessionClient<User> {
  client ??= createSessionClient<User>(
    {
      exchangeUrl: `${CLOUD_BASE_URL}/api/auth/token`,
      storage: bestEffortSessionStorage,
      autoMint: false,
    },
    billingWebSessionIdentity,
  )
  return client
}

const PENDING: SessionSnapshot<User> = {
  phase: 'pending',
  user: null,
  session: undefined,
}

const snapshot = shallowRef<SessionSnapshot<User>>(PENDING)
let listening = false

function listen(): void {
  if (listening) return
  listening = true
  const session = billingWebSessionClient()
  session.subscribe((next) => {
    snapshot.value = next
  })
  void billingWebSessionIdentity.activate()
}

export function billingWebSessionPhase(): SessionSnapshot<User>['phase'] {
  listen()
  return snapshot.value.phase
}

export function useBillingWebSession() {
  listen()
  return {
    phase: computed(() => snapshot.value.phase),
    user: computed(() => snapshot.value.user),
    session: computed(() =>
      snapshot.value.phase === 'authenticated'
        ? snapshot.value.session
        : undefined,
    ),
    failure: computed(() =>
      snapshot.value.phase === 'error' ? snapshot.value.failure : undefined,
    ),
  }
}
