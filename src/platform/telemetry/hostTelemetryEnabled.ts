import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { getDevOverride } from '@/utils/devFeatureFlagOverride'

const ENABLE_TELEMETRY_FEATURE = 'enable_telemetry'

export function isHostTelemetryEnabled(): boolean {
  const override = getDevOverride<boolean>(ENABLE_TELEMETRY_FEATURE)
  if (override !== undefined) return override

  return useRemoteConfigStore().config.enable_telemetry === true
}

/**
 * True only when the served config says telemetry is off. Before it loads the
 * flag is absent: consent is unknown, which is not an opt-out.
 */
export function isHostTelemetryOptedOut(): boolean {
  const override = getDevOverride<boolean>(ENABLE_TELEMETRY_FEATURE)
  if (override !== undefined) return !override

  return useRemoteConfigStore().config.enable_telemetry === false
}
