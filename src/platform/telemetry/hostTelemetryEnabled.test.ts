import { describe, expect, it } from 'vitest'

import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import {
  isHostTelemetryEnabled,
  isHostTelemetryOptedOut,
} from '@/platform/telemetry/hostTelemetryEnabled'

describe('host telemetry consent', () => {
  it('is unknown, not opted out, before the server config loads', () => {
    expect(isHostTelemetryEnabled()).toBe(false)
    expect(isHostTelemetryOptedOut()).toBe(false)
  })

  it('is opted out once the server config says telemetry is off', () => {
    useRemoteConfigStore().acceptConfig({ enable_telemetry: false }, false)

    expect(isHostTelemetryOptedOut()).toBe(true)
  })

  it('is not opted out when the server config omits the flag', () => {
    useRemoteConfigStore().acceptConfig({}, false)

    expect(isHostTelemetryOptedOut()).toBe(false)
  })

  it('is not opted out when telemetry is on', () => {
    useRemoteConfigStore().acceptConfig({ enable_telemetry: true }, false)

    expect(isHostTelemetryEnabled()).toBe(true)
    expect(isHostTelemetryOptedOut()).toBe(false)
  })
})
