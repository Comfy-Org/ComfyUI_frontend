import { setTelemetryRegistry } from '@comfyorg/telemetry'
import { isCloud } from '@/platform/distribution/types'
import { startLocalDesktopRunImageOutputFlag } from './desktopRunImageOutput'
import { isHostTelemetryEnabled } from './hostTelemetryEnabled'
import { TelemetryRegistry } from '@comfyorg/telemetry/TelemetryRegistry'
import { HostTelemetrySink } from './providers/host/HostTelemetrySink'

export function initHostTelemetry(): void {
  if (!window.__comfyDesktop2?.Telemetry) return
  if (!isCloud) {
    const stop = startLocalDesktopRunImageOutputFlag()
    if (stop) import.meta.hot?.dispose(stop)
  }
  if (!isHostTelemetryEnabled()) return

  const registry = new TelemetryRegistry()
  registry.registerProvider(new HostTelemetrySink())
  setTelemetryRegistry(registry)
}
