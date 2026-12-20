import { defineStore } from 'pinia'

import { api } from '@/scripts/api'

export const useLogSubscriptionStore = defineStore('logSubscription', () => {
  const holders = new Set<symbol>()
  let pending: Promise<void> = Promise.resolve()

  function setSubscribed(
    holder: symbol,
    enabled: boolean,
    sendRequest = true,
  ): Promise<void> {
    if (enabled) holders.add(holder)
    else holders.delete(holder)
    if (!sendRequest || (!enabled && holders.size > 0)) return Promise.resolve()

    const write = pending.then(() => api.subscribeLogs(holders.size > 0))
    pending = write.catch(() => {})
    return write
  }

  return { setSubscribed }
})
