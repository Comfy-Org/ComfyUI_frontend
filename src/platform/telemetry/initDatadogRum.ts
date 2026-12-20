import { createTimeoutSignal } from '@comfyorg/api-client/abortSignal'
// oxlint-disable-next-line no-restricted-imports -- the telemetry layer owns the sinks that reportError() fans out to
import { datadogRum } from '@datadog/browser-rum'
import { once } from 'es-toolkit'

import {
  COMFY_RUM_APPLICATION,
  COMFY_RUM_SESSION_PERSISTENCE,
} from '@comfyorg/shared-frontend-utils/telemetry'

import { rumBeforeSend } from './datadogRumBeforeSend'
import { trackUserManualRefresh } from './manualRefreshTracker'
import {
  installDatadogRum,
  resolveDeployEnv,
} from '@comfyorg/telemetry/rumContext'

const FRONTEND_CONTEXT_FETCH_TIMEOUT_MS = 1_000

async function setFrontendContext(): Promise<void> {
  const response = await fetch(window.location.origin, {
    method: 'HEAD',
    cache: 'no-store',
    signal: createTimeoutSignal(FRONTEND_CONTEXT_FETCH_TIMEOUT_MS),
  })
  if (!response.ok) return

  const frontendVersion = response.headers.get('X-Frontend-Version')
  if (frontendVersion !== __COMFYUI_FRONTEND_COMMIT__) return

  datadogRum.setGlobalContextProperty('version', frontendVersion)
}

async function initializeDatadogRum(env: string): Promise<void> {
  datadogRum.setGlobalContextProperty(
    'comfyui_frontend_version',
    __COMFYUI_FRONTEND_VERSION__,
  )
  await setFrontendContext().catch(() => {})
  if (datadogRum.getInitConfiguration()) return

  datadogRum.init({
    ...COMFY_RUM_APPLICATION,
    service: 'comfy-cloud-frontend',
    env,
    version: __COMFYUI_FRONTEND_COMMIT__,
    beforeSend: rumBeforeSend,
    sessionSampleRate: 100,
    sessionReplaySampleRate: 0,
    sessionPersistence: COMFY_RUM_SESSION_PERSISTENCE,
    trackFeatureFlagsForEvents: ['action', 'vital', 'long_task', 'resource'],
    allowedTracingUrls: [/^https:\/\/[^/]+\.comfy\.org/],
  })
  trackUserManualRefresh()
}

export const initDatadogRum = once(
  (hostname = window.location.hostname): Promise<void> => {
    installDatadogRum(datadogRum)
    const env = resolveDeployEnv(hostname)
    if (!env || datadogRum.getInitConfiguration()) return Promise.resolve()
    return initializeDatadogRum(env)
  },
)
