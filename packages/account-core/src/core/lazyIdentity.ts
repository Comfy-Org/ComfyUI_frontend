import type { AccountIdentity } from './identity'
import { brandIdentity } from './identity'
import type { AccountUser } from './sessionContracts'

export interface LazyIdentity<
  TUser extends AccountUser,
> extends AccountIdentity<TUser> {
  activate: () => Promise<void>
  deactivate: () => void
}

export function createUnavailableIdentity<
  TUser extends AccountUser,
>(): AccountIdentity<TUser> {
  return brandIdentity<TUser>({
    onUserChanged: (callback) => {
      callback(null)
      return () => undefined
    },
  })
}

export function createLazyIdentity<TUser extends AccountUser>(
  load: () => Promise<AccountIdentity<TUser>>,
): LazyIdentity<TUser> {
  const listeners = new Set<(user: TUser | null) => void>()
  let generation = 0
  let activation: Promise<void> | undefined
  let settleActivation: (() => void) | undefined
  let unsubscribe: (() => void) | undefined
  let lastDelivered: { readonly user: TUser | null } | undefined

  function deliver(user: TUser | null): void {
    lastDelivered = { user }
    listeners.forEach((listener) => listener(user))
  }

  async function subscribe(started: number, resolve: () => void) {
    const identity = await load()
    if (started !== generation) return
    unsubscribe = identity.onUserChanged((user) => {
      if (started !== generation) return
      resolve()
      deliver(user)
    })
  }

  function activate(): Promise<void> {
    if (activation) return activation
    const started = ++generation
    activation = new Promise<void>((resolve, reject) => {
      settleActivation = resolve
      subscribe(started, resolve).catch((error: unknown) => {
        if (started !== generation) return
        activation = undefined
        settleActivation = undefined
        try {
          deliver(null)
        } catch (deliverError) {
          console.warn(
            'lazyIdentity: a listener threw delivering signed-out after a load failure',
            deliverError,
          )
        } finally {
          reject(error)
        }
      })
    })
    return activation
  }

  function deactivate(): void {
    if (!activation) return
    generation += 1
    activation = undefined
    settleActivation?.()
    settleActivation = undefined
    unsubscribe?.()
    unsubscribe = undefined
    const wasSignedIn =
      lastDelivered !== undefined && lastDelivered.user !== null
    lastDelivered = undefined
    if (!wasSignedIn) return
    listeners.forEach((listener) => listener(null))
  }

  return {
    ...brandIdentity<TUser>({
      onUserChanged: (listener) => {
        listeners.add(listener)
        if (lastDelivered) listener(lastDelivered.user)
        return () => {
          listeners.delete(listener)
        }
      },
    }),
    activate,
    deactivate,
  }
}
