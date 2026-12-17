import { setTelemetryRegistry } from '@comfyorg/telemetry'
import { isHostTelemetryEnabled } from './hostTelemetryEnabled'
import { TelemetryRegistry } from '@comfyorg/telemetry/TelemetryRegistry'
import { HostTelemetrySink } from './providers/host/HostTelemetrySink'

export function initHostTelemetry(): void {
  if (!window.__comfyDesktop2?.Telemetry) return
  if (!isHostTelemetryEnabled()) return

  const registry = new TelemetryRegistry()
  registry.registerProvider(new HostTelemetrySink())
  setTelemetryRegistry(registry)
}
