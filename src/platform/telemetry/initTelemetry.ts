/**
 * Telemetry Provider - Cloud Initialization
 *
 * This module is only imported in cloud builds to keep
 * cloud telemetry code out of local/desktop bundles.
 */
import { setTelemetryRegistry } from '@comfyorg/telemetry'

import type { AdvertisingConsent } from './providers/cloud/GtmTelemetryProvider'

const IS_CLOUD_BUILD = __DISTRIBUTION__ === 'cloud'

let _initPromise: Promise<void> | null = null

/**
 * Initialize telemetry providers for cloud builds.
 * Must be called early in app startup (e.g., main.ts).
 * Safe to call multiple times - only initializes once.
 */
export async function initTelemetry(
  initialAdConsent: AdvertisingConsent = 'denied',
): Promise<void> {
  if (!IS_CLOUD_BUILD) return
  if (_initPromise) return _initPromise

  _initPromise = (async () => {
    const allowAds =
      initialAdConsent === 'granted' &&
      !(
        'globalPrivacyControl' in navigator &&
        navigator.globalPrivacyControl === true
      )
    const [
      { TelemetryRegistry },
      { MixpanelTelemetryProvider },
      { GtmTelemetryProvider },
      impact,
      { PostHogTelemetryProvider },
      { ClickHouseTelemetryProvider },
      syft,
      { CustomerIoTelemetryProvider },
      { DatadogRumTelemetryProvider },
      { SentryTelemetryProvider },
    ] = await Promise.all([
      import('@comfyorg/telemetry/TelemetryRegistry'),
      import('./providers/cloud/MixpanelTelemetryProvider'),
      import('./providers/cloud/GtmTelemetryProvider'),
      allowAds ? import('./providers/cloud/ImpactTelemetryProvider') : null,
      import('./providers/cloud/PostHogTelemetryProvider'),
      import('./providers/cloud/ClickHouseTelemetryProvider'),
      allowAds ? import('./providers/cloud/SyftTelemetryProvider') : null,
      import('./providers/cloud/CustomerIoTelemetryProvider'),
      import('./providers/cloud/DatadogRumTelemetryProvider'),
      import('./providers/cloud/SentryTelemetryProvider'),
    ])

    const registry = new TelemetryRegistry()
    registry.registerProvider(new MixpanelTelemetryProvider())
    registry.registerProvider(
      new GtmTelemetryProvider(allowAds ? 'granted' : 'denied'),
    )
    if (impact) registry.registerProvider(new impact.ImpactTelemetryProvider())
    registry.registerProvider(new PostHogTelemetryProvider())
    registry.registerProvider(new ClickHouseTelemetryProvider())
    if (syft) registry.registerProvider(new syft.SyftTelemetryProvider())
    registry.registerProvider(new CustomerIoTelemetryProvider())
    registry.registerProvider(new DatadogRumTelemetryProvider())
    registry.registerProvider(new SentryTelemetryProvider())

    setTelemetryRegistry(registry)
  })()

  return _initPromise
}
