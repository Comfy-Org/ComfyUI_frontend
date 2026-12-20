import type { TelemetryDispatcher } from './types'

let _telemetryRegistry: TelemetryDispatcher | null = null

export function useTelemetry(): TelemetryDispatcher | null {
  return _telemetryRegistry
}

export function setTelemetryRegistry(
  registry: TelemetryDispatcher | null,
): void {
  _telemetryRegistry = registry
}
