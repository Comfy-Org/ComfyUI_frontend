import { defineStore } from 'pinia'

import { api } from '@/scripts/api'

const WRITE_TIMEOUT_MS = 10_000

function withTimeout(request: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('Log subscription request timed out')),
      WRITE_TIMEOUT_MS
    )
  })
  return Promise.race([request, timeout]).finally(() => clearTimeout(timer))
}

export const useLogSubscriptionStore = defineStore('logSubscription', () => {
  const holders = new Set<symbol>()
  let pending: Promise<void> = Promise.resolve()

  function setSubscribed(
    holder: symbol,
    enabled: boolean,
    sendRequest = true
  ): Promise<void> {
    if (enabled) holders.add(holder)
    else holders.delete(holder)
    if (!sendRequest || (!enabled && holders.size > 0)) return Promise.resolve()

    const write = pending.then(() =>
      withTimeout(api.subscribeLogs(holders.size > 0))
    )
    pending = write.catch(() => {})
    return write
  }

  return { setSubscribed }
})
