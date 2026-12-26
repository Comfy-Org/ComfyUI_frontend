import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'

vi.mock(import('./providers/cloud/MixpanelTelemetryProvider'))
vi.mock(import('./providers/cloud/PostHogTelemetryProvider'))
vi.mock(import('./providers/cloud/ClickHouseTelemetryProvider'))
vi.mock(import('./providers/cloud/CustomerIoTelemetryProvider'))
vi.mock(import('./providers/cloud/DatadogRumTelemetryProvider'))
vi.mock(import('./providers/cloud/SentryTelemetryProvider'))

describe('Cloud advertising consent', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubGlobal('__DISTRIBUTION__', 'cloud')
    useRemoteConfigStore().acceptConfig(
      {
        gtm_container_id: 'GTM-TEST',
        ga_measurement_id: 'G-TEST',
        syftdata_source_id: 'src-test',
      },
      false,
    )
    vi.spyOn(document, 'head', 'get').mockReturnValue(
      document.createElement('head'),
    )
  })

  afterEach(async () => {
    const { setTelemetryRegistry } = await import('@comfyorg/telemetry')
    setTelemetryRegistry(null)
    Reflect.deleteProperty(navigator, 'globalPrivacyControl')
    window.__CONFIG__ = {}
    window.dataLayer = undefined
    window.gtag = undefined
    window.ire = undefined
    window.ire_o = undefined
    window.syft = undefined
    window.syftc = undefined
  })

  const off = { ads: 'denied', scripts: 0, userData: undefined }
  const on = {
    ads: 'granted',
    scripts: 1,
    userData: { email: 'test@example.com' },
  }

  it.for([
    { consent: undefined, privacy: false, expected: off },
    { consent: 'granted', privacy: true, expected: off },
    { consent: 'granted', privacy: false, expected: on },
  ] as const)(
    'initializes Cloud with consent $consent and Global Privacy Control $privacy',
    async ({ consent, privacy, expected }) => {
      Object.defineProperty(navigator, 'globalPrivacyControl', {
        value: privacy,
        configurable: true,
      })
      const { initTelemetry } = await import('./initTelemetry')
      await initTelemetry(consent)
      const { useTelemetry } = await import('@comfyorg/telemetry')
      useTelemetry()?.trackAuth({
        method: 'google',
        is_new_user: false,
        email: 'test@example.com',
      })

      expect(window.dataLayer?.[0]).toMatchObject({
        0: 'consent',
        1: 'default',
        2: { ad_storage: expected.ads },
      })
      const event = window.dataLayer?.at(-1)
      expect(event).toMatchObject({
        event: 'login',
        method: 'google',
      })
      expect(event?.user_data).toEqual(expected.userData)
      expect(
        document.head.querySelector('script[src*="gtag/js"]'),
      ).not.toBeNull()
      expect(
        document.head.querySelectorAll('script[src*="impactcdn.com"]'),
      ).toHaveLength(expected.scripts)
      expect(
        document.head.querySelectorAll('script[src*="cdn.sy-d.io"]'),
      ).toHaveLength(expected.scripts)
    },
  )
})
