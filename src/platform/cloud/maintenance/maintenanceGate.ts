import { reportError } from '@comfyorg/telemetry/reportError'
import { createApp, watch } from 'vue'
import type { App } from 'vue'

import { i18n } from '@/i18n'
import { api } from '@/scripts/api'

import { resolveMaintenanceBypass } from './maintenanceBypass'
import MaintenancePage from './MaintenancePage.vue'
import { reportBackendResponse, useMaintenanceStore } from './maintenanceStore'

const MAINTENANCE_FLAG = 'maintenance-page'
const BACKEND_PROBE_PATH = '/system_stats'

interface MaintenanceGate {
  watchFlag: () => Promise<void>
  stop: () => void
}

const bypassedGate: MaintenanceGate = {
  watchFlag: async () => {},
  stop: () => {},
}

async function probeBackend(): Promise<void> {
  try {
    reportBackendResponse(
      await fetch(api.apiURL(BACKEND_PROBE_PATH), { cache: 'no-store' }),
    )
  } catch {
    return
  }
}

/**
 * Covers the app with the maintenance page, and polls for its end, while Cloud is under maintenance.
 * Does nothing in a browser that asked to skip the page.
 */
export function startMaintenanceGate(): MaintenanceGate {
  if (resolveMaintenanceBypass(window.location.search)) return bypassedGate
  const store = useMaintenanceStore()
  let page: { app: App; host: HTMLElement } | undefined
  let pollTimer: ReturnType<typeof setTimeout> | undefined
  let reloadFlags: (() => void) | undefined

  function showPage(): void {
    if (page) return
    const host = document.body.appendChild(document.createElement('div'))
    const app = createApp(MaintenancePage).use(i18n)
    app.mount(host)
    page = { app, host }
  }

  function hidePage(): void {
    page?.app.unmount()
    page?.host.remove()
    page = undefined
  }

  async function poll(): Promise<void> {
    if (store.flagEnabled) reloadFlags?.()
    if (store.backendUnderMaintenance) await probeBackend()
    if (store.underMaintenance) schedulePoll()
  }

  function schedulePoll(): void {
    clearTimeout(pollTimer)
    pollTimer = setTimeout(() => void poll(), store.pollDelayMs)
  }

  const stopWatching = watch(
    () => store.underMaintenance,
    (underMaintenance) => {
      if (underMaintenance) {
        showPage()
        schedulePoll()
      } else {
        clearTimeout(pollTimer)
        hidePage()
      }
    },
    { immediate: true },
  )

  async function watchFlag(): Promise<void> {
    try {
      const { default: posthog } = await import('posthog-js')
      reloadFlags = () => posthog.reloadFeatureFlags()
      posthog.onFeatureFlags((_flags, _variants, context) => {
        if (context?.errorsLoading) return
        store.dispatch({
          type: 'flagEvaluated',
          enabled:
            posthog.isFeatureEnabled(MAINTENANCE_FLAG, { fresh: true }) ===
            true,
        })
      })
    } catch (error) {
      reportError(error, {
        errorType: 'failure_watching_maintenance_flag',
        surface: 'platform',
      })
    }
  }

  return {
    watchFlag,
    stop: () => {
      stopWatching()
      clearTimeout(pollTimer)
      hidePage()
    },
  }
}
