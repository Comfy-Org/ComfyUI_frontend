import { defineStore } from 'pinia'

import { api } from '@/scripts/api'

export const useLogSubscriptionStore = defineStore('logSubscription', () => {
  const holders = new Set<symbol>()

  /** Keeps the shared server log subscription on while any holder needs it. */
  async function setSubscribed(holder: symbol, enabled: boolean) {
    if (enabled) holders.add(holder)
    else holders.delete(holder)
    if (enabled || holders.size === 0) await api.subscribeLogs(enabled)
  }

  return { setSubscribed }
})
