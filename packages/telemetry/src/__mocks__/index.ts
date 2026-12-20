import type {
  setTelemetryRegistry as realSetTelemetryRegistry,
  useTelemetry as realUseTelemetry,
} from '@comfyorg/telemetry'
import { TelemetryRegistry } from '@comfyorg/telemetry/TelemetryRegistry'
import { vi } from 'vitest'

const telemetryMock = vi.mockObject(new TelemetryRegistry())
export const useTelemetry = vi.fn<typeof realUseTelemetry>(() => telemetryMock)
export const setTelemetryRegistry = vi.fn<typeof realSetTelemetryRegistry>()
