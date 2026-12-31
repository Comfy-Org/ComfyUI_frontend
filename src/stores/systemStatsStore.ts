import type { SystemStats } from '@comfyorg/api-client/types'
import { useAsyncState } from '@vueuse/core'
import { defineStore } from 'pinia'

import { isCloud, isDesktop } from '@/platform/distribution/types'
import { api } from '@/scripts/api'

function isNetworkTimeout(err: unknown): boolean {
  return (
    err instanceof DOMException &&
    (err.name === 'TimeoutError' || err.name === 'AbortError')
  )
}

function hasSystemBlock(stats: unknown): stats is SystemStats {
  return (
    typeof stats === 'object' &&
    stats !== null &&
    'system' in stats &&
    typeof stats.system === 'object' &&
    stats.system !== null
  )
}

export const useSystemStatsStore = defineStore('systemStats', () => {
  const fetchSystemStatsData = async (): Promise<SystemStats | null> => {
    try {
      const stats: unknown = await api.getSystemStats()
      return hasSystemBlock(stats) ? stats : null
    } catch (err) {
      console.error('Error fetching system stats:', err)
      throw err
    }
  }

  const {
    state: systemStats,
    isLoading,
    error,
    isReady: isInitialized,
    execute: refetchSystemStats,
  } = useAsyncState<SystemStats | null>(
    fetchSystemStatsData,
    null, // initial value
    {
      immediate: true,
      onError: (err) => {
        if (!isNetworkTimeout(err) && 'reportError' in globalThis) {
          globalThis.reportError(err)
        }
      },
    },
  )

  function getFormFactor(): string {
    if (isCloud) {
      return 'cloud'
    }

    if (!systemStats.value?.system.os) {
      return 'other'
    }

    const os = systemStats.value.system.os.toLowerCase()

    if (isDesktop) {
      if (os.includes('windows')) {
        return 'desktop-windows'
      }
      if (os.includes('darwin') || os.includes('mac')) {
        return 'desktop-mac'
      }
    } else {
      // Git/source installation
      if (os.includes('windows')) {
        return 'git-windows'
      }
      if (os.includes('darwin') || os.includes('mac')) {
        return 'git-mac'
      }
      if (os.includes('linux')) {
        return 'git-linux'
      }
    }

    return 'other'
  }

  return {
    systemStats,
    isLoading,
    error,
    isInitialized,
    refetchSystemStats,
    getFormFactor,
  }
})
