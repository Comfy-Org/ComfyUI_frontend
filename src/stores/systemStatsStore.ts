import { useAsyncState } from '@vueuse/core'
import { defineStore } from 'pinia'

import { isCloud, isDesktop } from '@/platform/distribution/types'
import type { SystemStats } from '@comfyorg/api-client/types'
import { api } from '@/scripts/api'

function isNetworkTimeout(err: unknown): boolean {
  return (
    err instanceof DOMException &&
    (err.name === 'TimeoutError' || err.name === 'AbortError')
  )
}

export const useSystemStatsStore = defineStore('systemStats', () => {
  const fetchSystemStatsData = async () => {
    try {
      return await api.getSystemStats()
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
    execute: refetchSystemStats
  } = useAsyncState<SystemStats | null>(
    fetchSystemStatsData,
    null, // initial value
    {
      immediate: true,
      onError: (err) => {
        if (!isNetworkTimeout(err) && 'reportError' in globalThis) {
          globalThis.reportError(err)
        }
      }
    }
  )

  function getFormFactor(): string {
    if (isCloud) {
      return 'cloud'
    }

    if (!systemStats.value?.system.os) {
      return 'other'
    }

    const os = systemStats.value.system.os.toLowerCase()
    const isDesktopInstall =
      isDesktop ||
      systemStats.value.system.deploy_environment?.startsWith('local-desktop')

    if (isDesktopInstall) {
      if (os.startsWith('win')) {
        return 'desktop-win'
      }
      if (os.includes('darwin') || os.includes('mac')) {
        return 'desktop-mac'
      }
      if (os.includes('linux')) {
        return 'desktop-linux'
      }
    } else {
      // Git/source installation
      if (os.startsWith('win')) {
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
    getFormFactor
  }
})
