import type { AccountCredential, CrossTabRefreshPort } from '#/core/session'
import type { VisibilityPort } from '#/core/webSessionIdentity'

export function createWebCrossTabRefreshPort<Message = AccountCredential>():
  | CrossTabRefreshPort<Message>
  | undefined {
  if (typeof BroadcastChannel === 'undefined') return undefined
  if (typeof navigator === 'undefined') return undefined
  const locks = (navigator as Partial<Navigator>).locks
  if (!locks) return undefined
  try {
    const probe = new BroadcastChannel('@comfyorg/account-core cross-tab probe')
    probe.close()
  } catch {
    return undefined
  }
  const channels = new Map<
    string,
    { channel: BroadcastChannel; subscribers: number }
  >()
  return {
    requestLeadership(key, onAcquired) {
      const controller = new AbortController()
      let disposed = false
      let releaseHeld: (() => void) | undefined
      void locks
        .request(key, { signal: controller.signal }, () => {
          if (disposed) return
          onAcquired()
          // oxlint-disable-next-line typescript/no-unnecessary-condition
          if (disposed) return
          return new Promise<void>((resolve) => {
            releaseHeld = resolve
          })
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'AbortError') {
            return
          }
          console.warn('Cross-tab refresh leadership request failed:', error)
        })
      return () => {
        disposed = true
        controller.abort()
        releaseHeld?.()
      }
    },
    publishCredential(key, credential) {
      const entry = channels.get(key)
      if (entry !== undefined) {
        entry.channel.postMessage(credential)
        return
      }
      const channel = new BroadcastChannel(key)
      channel.postMessage(credential)
      channel.close()
    },
    onCredential(key, callback) {
      let entry = channels.get(key)
      if (entry === undefined) {
        entry = { channel: new BroadcastChannel(key), subscribers: 0 }
        channels.set(key, entry)
      }
      entry.subscribers += 1
      const subscribed = entry
      const handler = (event: MessageEvent) => {
        const message: unknown = event.data
        callback(message)
      }
      subscribed.channel.addEventListener('message', handler)
      let active = true
      return () => {
        if (!active) return
        active = false
        subscribed.channel.removeEventListener('message', handler)
        subscribed.subscribers -= 1
        if (subscribed.subscribers === 0) {
          subscribed.channel.close()
          if (channels.get(key) === subscribed) channels.delete(key)
        }
      }
    },
  }
}

export function createWebVisibilityPort(): VisibilityPort | undefined {
  if (typeof document === 'undefined') return undefined
  const isVisible = () => document.visibilityState === 'visible'
  return {
    isVisible,
    onChange: (listener) => {
      const handler = () => listener(isVisible())
      document.addEventListener('visibilitychange', handler)
      return () => document.removeEventListener('visibilitychange', handler)
    },
  }
}
