import type { ApiAuthProvider } from '@comfyorg/api-client/apiAuthProvider'
import { AUTH_INIT_TIMEOUT_MS } from '@comfyorg/api-client/apiTimeouts'
import { useTelemetry } from '@comfyorg/telemetry'
import { promiseTimeout, until } from '@vueuse/core'
import { storeToRefs } from 'pinia'

import { useAuthStore } from '@/platform/auth/stores/authStore'
import {
  fetchWithUnifiedRemint,
  shouldRemintCloudRequest,
} from '@/platform/auth/unified/remintRetry'
import { api } from '@/scripts/api'

async function trackWsTokenUnavailable(): Promise<void> {
  try {
    if (!(await shouldRemintCloudRequest())) return
    useTelemetry()?.trackUnifiedAuthRetry({
      transport: 'ws',
      outcome: 'failed',
      failure_reason: 'token_unavailable',
    })
  } catch (err) {
    console.warn('Failed to report WebSocket token unavailability:', err)
  }
}

const cloudApiAuthProvider: ApiAuthProvider = {
  async waitForInitialization() {
    const authStore = useAuthStore()
    if (authStore.isInitialized) return

    const { isInitialized } = storeToRefs(authStore)
    try {
      await Promise.race([
        until(isInitialized).toBe(true),
        promiseTimeout(AUTH_INIT_TIMEOUT_MS),
      ])
    } catch {
      console.warn(
        `Firebase auth initialization timeout after ${AUTH_INIT_TIMEOUT_MS / 1000} seconds`,
      )
    }
  },

  async getAuthHeader() {
    try {
      return await useAuthStore().getAuthHeader()
    } catch (error) {
      console.warn('Failed to get auth header:', error)
      return null
    }
  },

  async getAuthToken(request) {
    try {
      return await useAuthStore().getAuthToken(request)
    } catch (error) {
      void trackWsTokenUnavailable()
      console.warn('Could not get auth token for WebSocket connection:', error)
      return undefined
    }
  },

  shouldRetryOn401: shouldRemintCloudRequest,
  fetch: fetchWithUnifiedRemint,
}

export function installCloudApiAuth(): void {
  api.setAuthProvider(cloudApiAuthProvider)
}
