import { until, useAsyncState } from '@vueuse/core'
import axios from 'axios'
import { defineStore, storeToRefs } from 'pinia'

import { bootCloudIdentity } from '@/platform/auth/session/cloudIdentityBoot'
import { needsWorkspaceAccountChoice } from '@/platform/auth/session/workspaceSignInHandoff'
import { isCloud } from '@/platform/distribution/types'
import { bootstrapTracer } from '@/platform/telemetry/perf/bootstrapTracer'
import { useSettingStore } from '@/platform/settings/settingStore'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { isSignedOutPreview } from '@/platform/cloud/signedOutPreview/signedOutPreview'
import { api } from '@/scripts/api'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useUserStore } from '@/platform/localUsers/userStore'

/**
 * The browser aborts in-flight XHRs when the page unloads or redirects (e.g.
 * the cloud login/user-check flow during boot). That is not a failure of the
 * request, and rethrowing it makes `useAsyncState` hand it to
 * `globalThis.reportError`, which Sentry records as an unhandled error. The
 * i18n request sets no axios timeout, so ECONNABORTED here is always an abort.
 */
function isAbortedRequest(error: unknown): boolean {
  return (
    axios.isCancel(error) ||
    (axios.isAxiosError(error) && error.code === axios.AxiosError.ECONNABORTED)
  )
}

const TRANSIENT_STATUSES = new Set([429, 502, 503, 504])
const I18N_RETRY_DELAY_MS = 1_000

/**
 * A dropped connection (no response, e.g. a network blip or a navigation the
 * browser reports as a network error) or a rate-limit/gateway response is
 * usually gone a moment later, so it is worth one retry before surfacing.
 */
function isTransientFailure(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false
  const status = error.response?.status
  return status === undefined || TRANSIENT_STATUSES.has(status)
}

async function requestCustomNodesI18n() {
  try {
    return await api.getCustomNodesI18n()
  } catch (error) {
    if (!isTransientFailure(error) || isAbortedRequest(error)) throw error
    await new Promise((resolve) => setTimeout(resolve, I18N_RETRY_DELAY_MS))
    return await api.getCustomNodesI18n()
  }
}

/**
 * Backends that vendor no custom-node locale files do not implement
 * `/api/i18n`, so a 404 means "no custom-node translations", not a failure.
 * An aborted request (page unload/redirect) is likewise treated as none.
 * Transient failures are retried once before they surface.
 */
async function fetchCustomNodesI18n() {
  try {
    return await requestCustomNodesI18n()
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 404) return
    if (isAbortedRequest(error)) return
    throw error
  }
}

// Matches the Firebase-auth-wait timeout used elsewhere (router.ts,
// WorkspaceAuthGate.vue) so a broken/stale session fails this bounded wait
// on the same schedule those already fail theirs.
const AUTH_WAIT_TIMEOUT_MS = 16_000
const AUTH_WAIT_RETRY_DELAY_MS = 3_000

/**
 * Waits for Firebase auth initialization to complete, bounded so a stale
 * token or a broken auth response can never hang bootstrap forever.
 *
 * Only isInitialized is awaited — onAuthStateChanged fires with null for
 * signed-out users, so a signed-out load resolves this wait immediately
 * instead of burning the timeout and firing a false Sentry report. Waiting
 * for an actual user is a separate, unbounded wait in the caller.
 *
 * Retries once after a short delay; if auth is still unresolved, reports it
 * to every observability sink and lets bootstrap continue rather than leaving
 * the caller stuck.
 */
async function waitForCloudAuth(): Promise<void> {
  const { isInitialized } = storeToRefs(useAuthStore())
  const waitForResolution = () =>
    until(isInitialized).toBe(true, {
      timeout: AUTH_WAIT_TIMEOUT_MS,
      throwOnTimeout: true
    })

  try {
    await waitForResolution()
  } catch (error) {
    console.warn(
      '[bootstrapStore] Auth did not resolve in time, retrying once',
      error
    )
    await new Promise((resolve) =>
      setTimeout(resolve, AUTH_WAIT_RETRY_DELAY_MS)
    )
    try {
      await waitForResolution()
    } catch (retryError) {
      reportError(retryError, {
        surface: 'platform',
        errorType: 'bootstrap_auth_wait_timeout'
      })
    }
  }
}

export const useBootstrapStore = defineStore('bootstrap', () => {
  const settingStore = useSettingStore()
  const workflowStore = useWorkflowStore()

  const {
    isReady: isI18nReady,
    error: i18nError,
    execute: loadI18n
  } = useAsyncState(
    () =>
      bootstrapTracer.settle('bootstrap/i18n', async () => {
        const { mergeCustomNodesI18n } = await import('@/i18n')
        const i18nData = await fetchCustomNodesI18n()
        if (i18nData) mergeCustomNodesI18n(i18nData)
      }),
    undefined,
    { immediate: false }
  )

  let storesLoaded = false

  function loadAuthenticatedStores(): Promise<void>[] {
    if (storesLoaded) return []
    storesLoaded = true

    return [
      bootstrapTracer.settle('bootstrap/settings', () => settingStore.load()),
      bootstrapTracer.settle('bootstrap/workflows', () =>
        workflowStore.loadWorkflows()
      )
    ]
  }

  async function startStoreBootstrap() {
    void loadI18n()

    if (isCloud) {
      await bootstrapTracer.settle('auth-gate/initialized', waitForCloudAuth)
      await bootstrapTracer.settle('auth-gate/identity', bootCloudIdentity)

      const authStore = useAuthStore()
      const apiKeyAuthStore = useApiKeyAuthStore()
      await bootstrapTracer.settle('auth-gate/sign-in', () =>
        until(
          () =>
            !needsWorkspaceAccountChoice() &&
            (authStore.isAuthenticated ||
              apiKeyAuthStore.isAuthenticated ||
              isSignedOutPreview())
        ).toBe(true)
      )
    }

    const userStore = useUserStore()
    await bootstrapTracer.settle('auth-gate/user-store', () =>
      userStore.initialize()
    )

    const { needsLogin } = storeToRefs(userStore)
    await bootstrapTracer.settle('auth-gate/needs-login', () =>
      until(needsLogin).toBe(false)
    )

    if (!isCloud) {
      api.prefetchNodeDefs()
    }
    const storeLoads = loadAuthenticatedStores()
    void Promise.allSettled(storeLoads).then(() => {
      bootstrapTracer.milestone('stores-ready')
    })
  }

  return {
    isI18nReady,
    i18nError,
    startStoreBootstrap
  }
})
