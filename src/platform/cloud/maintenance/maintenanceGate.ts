import { safeSessionStorage } from '@comfyorg/shared-frontend-utils/safeStorage'
import { reportError } from '@comfyorg/telemetry/reportError'
import { createApp, watch } from 'vue'
import type { App } from 'vue'

import { i18n } from '@/i18n'
import { api } from '@/scripts/api'

import { resolveMaintenanceBypass } from './maintenanceBypass'
import MaintenancePage from './MaintenancePage.vue'
import { useMaintenanceStore } from './maintenanceStore'

const MAINTENANCE_FLAG = 'maintenance-page'
const BACKEND_PROBE_PATH = '/system_stats'
const PROBE_TIMEOUT_MS = 10_000
const EARLY_PROBE_DELAY_MS = 2_000
const FLAG_ANSWER_WAIT_MS = 3_000
const MAX_UNANSWERED_FLAG_POLLS = 3
const RELOADED_AT_KEY = 'Comfy.Cloud.MaintenancePageReloadedAt'
const MIN_RELOAD_INTERVAL_MS = 10 * 60_000

interface MaintenanceGate {
  watchFlag: () => Promise<void>
  stop: () => void
}

interface ShownPage {
  app: App
  host: HTMLElement
  covered: Element[]
  focused: Element | null
}

const bypassedGate: MaintenanceGate = {
  watchFlag: async () => {},
  stop: () => {},
}

async function probeBackend(
  stopped: AbortSignal,
): Promise<Response | undefined> {
  const probe = new AbortController()
  const abort = () => probe.abort()
  const deadline = setTimeout(abort, PROBE_TIMEOUT_MS)
  stopped.addEventListener('abort', abort, { once: true })
  try {
    return await fetch(api.apiURL(BACKEND_PROBE_PATH), {
      cache: 'no-store',
      signal: probe.signal,
    })
  } catch {
    return undefined
  } finally {
    clearTimeout(deadline)
    stopped.removeEventListener('abort', abort)
  }
}

function settledWithin(pending: Promise<void>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    void pending.then(() => {
      clearTimeout(timer)
      resolve()
    })
  })
}

/** Reloads at most once per interval in this tab, and only if the tab can remember that it did. */
function reloadPageOnce(): void {
  if (!safeSessionStorage.isPersistent) return
  const reloadedAt = Number(safeSessionStorage.getItem(RELOADED_AT_KEY))
  if (Date.now() - reloadedAt < MIN_RELOAD_INTERVAL_MS) return
  if (safeSessionStorage.setItem(RELOADED_AT_KEY, String(Date.now())) !== 'ok')
    return
  window.location.reload()
}

/**
 * Covers the app with the maintenance page, and polls for its end, while Cloud is under maintenance.
 * Does nothing in a browser that asked to skip the page.
 */
export function startMaintenanceGate(): MaintenanceGate {
  if (resolveMaintenanceBypass(window.location.search)) return bypassedGate
  const store = useMaintenanceStore()
  const stopped = new AbortController()
  let page: ShownPage | undefined
  let pollTimer: ReturnType<typeof setTimeout> | undefined
  let pollDueAt = Infinity
  let polling = false
  let reloadFlags: (() => void) | undefined
  let awaitingFlagAnswer = false
  let unansweredFlagPolls = 0
  let onFlagAnswer = () => {}

  function showPage(): void {
    if (page) return
    const covered = [...document.body.children].filter(
      (element) => !element.hasAttribute('inert'),
    )
    const focused = document.activeElement
    for (const element of covered) element.setAttribute('inert', '')
    const host = document.body.appendChild(document.createElement('div'))
    const app = createApp(MaintenancePage).use(i18n)
    app.mount(host)
    page = { app, host, covered, focused }
  }

  function hidePage(): void {
    if (!page) return
    const { app, host, covered, focused } = page
    page = undefined
    app.unmount()
    host.remove()
    for (const element of covered) element.removeAttribute('inert')
    if (focused instanceof HTMLElement && focused.isConnected) focused.focus()
  }

  function askFlag(): Promise<void> {
    if (!reloadFlags) return Promise.resolve()
    if (awaitingFlagAnswer) unansweredFlagPolls++
    awaitingFlagAnswer = true
    const answered = new Promise<void>((resolve) => {
      onFlagAnswer = resolve
    })
    reloadFlags()
    return answered
  }

  // posthog-js stops asking after repeated failures, so a flag that was on
  // could hold the page for good; a fresh load starts from no flag at all.
  function reloadIfFlagStoppedAnswering(): void {
    if (
      unansweredFlagPolls >= MAX_UNANSWERED_FLAG_POLLS &&
      store.flagEnabled &&
      !store.backendUnderMaintenance &&
      navigator.onLine
    ) {
      reloadPageOnce()
    }
  }

  async function poll(): Promise<void> {
    polling = true
    pollDueAt = Infinity
    const flagAnswer = askFlag()
    reloadIfFlagStoppedAnswering()
    if (store.backendUnderMaintenance) {
      // The flag goes first so a recovered backend cannot uncover the app
      // just before the flag is found to be on.
      await settledWithin(flagAnswer, FLAG_ANSWER_WAIT_MS)
      if (stopped.signal.aborted) return
      const response = await probeBackend(stopped.signal)
      if (response) store.dispatch({ type: 'probeAnswered', response })
    }
    polling = false
    if (store.underMaintenance) schedulePoll(store.pollDelayMs)
  }

  function schedulePoll(delayMs: number): void {
    clearTimeout(pollTimer)
    if (stopped.signal.aborted) return
    pollDueAt = Date.now() + delayMs
    pollTimer = setTimeout(() => void poll(), delayMs)
  }

  function cancelPoll(): void {
    clearTimeout(pollTimer)
    pollDueAt = Infinity
  }

  const stopWatchingState = watch(
    () => store.underMaintenance,
    (underMaintenance) => {
      if (underMaintenance) {
        showPage()
        schedulePoll(store.pollDelayMs)
      } else {
        cancelPoll()
        hidePage()
      }
    },
    { immediate: true },
  )

  const stopWatchingPace = watch(
    () => store.pollDelayMs,
    (delayMs) => {
      if (store.underMaintenance && !polling) schedulePoll(delayMs)
    },
  )

  const stopWatchingHints = watch(
    () => store.recoveryHinted,
    (hinted) => {
      if (!hinted || polling) return
      if (Date.now() + EARLY_PROBE_DELAY_MS < pollDueAt)
        schedulePoll(EARLY_PROBE_DELAY_MS)
    },
  )

  async function watchFlag(): Promise<void> {
    try {
      const { default: posthog } = await import('posthog-js')
      reloadFlags = () => posthog.reloadFeatureFlags()
      posthog.onFeatureFlags((_flags, _variants, context) => {
        if (context?.errorsLoading) return
        awaitingFlagAnswer = false
        unansweredFlagPolls = 0
        store.dispatch({
          type: 'flagEvaluated',
          enabled:
            posthog.isFeatureEnabled(MAINTENANCE_FLAG, { fresh: true }) ===
            true,
        })
        onFlagAnswer()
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
      stopped.abort()
      stopWatchingState()
      stopWatchingPace()
      stopWatchingHints()
      cancelPoll()
      hidePage()
    },
  }
}
