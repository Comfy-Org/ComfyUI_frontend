import type { DatadogRum } from '@datadog/browser-rum'

import type { DeployEnv } from '@comfyorg/shared-frontend-utils/telemetry'

const DATADOG_ENV_BY_HOSTNAME = new Map<string, DeployEnv>([
  ['cloud.comfy.org', 'prod-v2'],
  ['stagingcloud.comfy.org', 'stg-v2'],
  ['testcloud.comfy.org', 'test-v2'],
])

let installedRum: DatadogRum | undefined

export function resolveDeployEnv(
  hostname = window.location.hostname,
): DeployEnv | undefined {
  return (
    DATADOG_ENV_BY_HOSTNAME.get(hostname) ??
    (hostname.endsWith('.testenvs.comfy.org') ? 'test-v2' : undefined)
  )
}

export function installDatadogRum(rum: DatadogRum): void {
  installedRum = rum
}

export function getDatadogRum(): DatadogRum | undefined {
  return installedRum
}
