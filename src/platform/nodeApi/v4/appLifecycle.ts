import { createListeners } from '@/platform/nodeApi/shared/listeners'
import type { Unsubscribe } from '@/platform/extApi/types'

interface AppLifecycle {
  onReady(listener: () => void): Unsubscribe
  markStarting(): void
  markReady(): void
}

export function createAppLifecycle(): AppLifecycle {
  const waiting = createListeners('onReady')
  let ready = false
  const deliverIfReady = () => {
    if (ready) waiting.drain()
  }

  return {
    onReady(listener) {
      const stop = waiting.subscribe(listener)
      if (ready) queueMicrotask(deliverIfReady)
      return stop
    },

    markStarting() {
      ready = false
    },

    markReady() {
      if (ready) return
      ready = true
      waiting.drain()
    }
  }
}
