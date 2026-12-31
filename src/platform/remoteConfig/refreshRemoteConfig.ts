import { createTimeoutSignal } from '@comfyorg/api-client/abortSignal'
import { reportError } from '@comfyorg/telemetry/reportError'
import { delay } from 'es-toolkit'

import { getFirebaseConfigSource } from '@/platform/auth/config/firebase'
import {
  reportBackendResponse,
  useMaintenanceStore,
} from '@/platform/cloud/maintenance/maintenanceStore'
import { isLoopbackHost } from '@/utils/loopbackHost'

import { useRemoteConfigStore } from './remoteConfigStore'

// Cap the bootstrap fetch so a wedged /features endpoint can never block app.mount indefinitely.
// A same-origin GET against the local comfyui server should resolve in well under a second;
// on timeout consumers retain the last known config or use build-time defaults.
const FEATURES_FETCH_TIMEOUT_MS = 5_000

interface RefreshRemoteConfigOptions {
  /**
   * Whether to use authenticated API (default: true).
   * Set to false during bootstrap before auth is initialized.
   */
  useAuth?: boolean
  signal?: AbortSignal
}

let refreshGeneration = 0
let authenticatedLoadingGeneration: number | undefined
const activeRefreshControllers = new Set<AbortController>()

export function invalidateRemoteConfig(): void {
  refreshGeneration++
  authenticatedLoadingGeneration = undefined
  for (const controller of activeRefreshControllers) controller.abort()
  activeRefreshControllers.clear()
  useRemoteConfigStore().invalidate()
}

async function fetchRemoteConfig(
  useAuth: boolean,
  signal?: AbortSignal,
  omitProject = false,
): Promise<{ response: Response; authenticated: boolean }> {
  const { api } = await import('@/scripts/api')
  if (!useAuth) {
    const response = await fetch(api.apiURL('/features'), {
      cache: 'no-store',
      signal,
    })
    reportBackendResponse(response)
    return { response, authenticated: false }
  }
  let authenticated = false
  const response = await api.fetchApi('/features', {
    omitProject,
    cache: 'no-store',
    signal,
    onAuthHeader: (attached) => {
      authenticated = attached
    },
  })
  return { response, authenticated }
}

export async function refreshFreeTierBalance(isCurrent: () => boolean) {
  const store = useRemoteConfigStore()
  if (!isCurrent() || !store.config.free_tier_balance?.remaining) return
  const read = store.beginBalanceRead()
  const signal = createTimeoutSignal(FEATURES_FETCH_TIMEOUT_MS)
  try {
    const { response, authenticated } = await fetchRemoteConfig(
      true,
      signal,
      true,
    )
    if (!response.ok || !authenticated || !isCurrent()) return
    const { zGetFeaturesResponse } = await import('@comfyorg/ingest-types/zod')
    const parsed = zGetFeaturesResponse
      .pick({ free_tier_balance: true })
      .safeParse(await response.json())
    const balance = parsed.data?.free_tier_balance
    if (
      !balance ||
      balance.allowance < 0 ||
      balance.used < 0 ||
      balance.remaining !== Math.max(0, balance.allowance - balance.used) ||
      signal.aborted ||
      !isCurrent()
    )
      return
    store.acceptFreeTierBalance(balance, read)
  } catch (error) {
    if (signal.aborted || !isCurrent()) return
    reportError(error, {
      surface: 'workspace',
      errorType: 'error_refreshing_free_tier_balance',
      level: 'warning',
    })
  }
}

/** Loads `/features` into the remote config store, anonymously or with auth. */
export async function refreshRemoteConfig(
  options: RefreshRemoteConfigOptions = {},
): Promise<void> {
  const { useAuth = true, signal } = options
  const generation = ++refreshGeneration
  const store = useRemoteConfigStore()
  const balanceRead = store.beginBalanceRead()
  const previousAuthenticatedState = store.authenticatedLoadState
  if (useAuth && previousAuthenticatedState !== 'authenticated') {
    store.beginAuthenticatedLoad()
    authenticatedLoadingGeneration = generation
  }
  const controller = new AbortController()
  activeRefreshControllers.add(controller)
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) abort()

  const timeoutId = setTimeout(
    () => controller.abort(),
    FEATURES_FETCH_TIMEOUT_MS,
  )

  try {
    const { response, authenticated } = await fetchRemoteConfig(
      useAuth,
      controller.signal,
    )
    if (generation !== refreshGeneration) return
    if (signal?.aborted) return

    if (response.ok) {
      const config = await response.json()
      if (generation !== refreshGeneration) return
      if (signal?.aborted) return
      if (useAuth && !authenticated) {
        console.warn(
          'Rejected authenticated remote config response without credentials',
        )
        authenticatedLoadingGeneration = undefined
        store.failLoad(true)
        return
      }
      authenticatedLoadingGeneration = undefined
      store.acceptConfig(config, useAuth, balanceRead)
      return
    }
    console.warn('Failed to load remote config:', response.statusText)
    if (useAuth) authenticatedLoadingGeneration = undefined
    store.failLoad(useAuth, { reason: 'http', status: response.status })
  } catch (error) {
    if (generation !== refreshGeneration) return
    if (signal?.aborted) return
    console.error('Failed to fetch remote config:', error)
    if (useAuth) authenticatedLoadingGeneration = undefined
    store.failLoad(useAuth, {
      reason: controller.signal.aborted ? 'timeout' : 'network',
    })
  } finally {
    if (authenticatedLoadingGeneration === generation) {
      store.abandonAuthenticatedLoad(previousAuthenticatedState)
      authenticatedLoadingGeneration = undefined
    }
    clearTimeout(timeoutId)
    signal?.removeEventListener('abort', abort)
    activeRefreshControllers.delete(controller)
  }
}

const BOOTSTRAP_RETRY_BASE_MS = 1_000
const BOOTSTRAP_RETRY_MAX_MS = 10_000
const BOOTSTRAP_UNNAMED_PROJECT_READS = 1

function servesLocalCloud(): boolean {
  return isLoopbackHost(window.location.hostname)
}

/**
 * Blocks until the server names the Firebase project; a loopback harness,
 * whose server never sends one, stops after a further read instead.
 */
export async function loadRemoteConfigUntilReady(): Promise<void> {
  let unnamedProjectReads = 0
  for (let attempt = 0; ; attempt++) {
    await refreshRemoteConfig({ useAuth: false })
    if (useRemoteConfigStore().loadState !== 'error') {
      if (getFirebaseConfigSource() === 'server') return
      unnamedProjectReads++
      if (unnamedProjectReads === 1) {
        reportError(
          new Error(
            'Startup read answered without naming the Firebase project',
          ),
          {
            surface: 'workspace',
            errorType: 'startup_remote_config_without_firebase_project',
            level: 'warning',
            context: { localCloud: servesLocalCloud() },
          },
        )
      }
      if (
        servesLocalCloud() &&
        unnamedProjectReads > BOOTSTRAP_UNNAMED_PROJECT_READS
      )
        return
    }
    const maintenance = useMaintenanceStore()
    await delay(
      maintenance.backendUnderMaintenance
        ? maintenance.pollDelayMs
        : Math.min(
            BOOTSTRAP_RETRY_BASE_MS * 2 ** attempt,
            BOOTSTRAP_RETRY_MAX_MS,
          ),
    )
  }
}
