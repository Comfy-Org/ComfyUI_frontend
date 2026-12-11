import type { ComfyDesktop2TelemetryBridge } from '@comfyorg/comfyui-desktop-bridge-types'
import type {
  RunImageOutputOutcome,
  TelemetryEvents
} from '@comfyorg/telemetry/types'

import { isDesktop } from '@/platform/distribution/types'

type RunImageOutputBridge = ComfyDesktop2TelemetryBridge & {
  captureRunImageOutput?: (
    name:
      | typeof TelemetryEvents.WORKFLOW_RUN_IMAGE_OUTPUT_STARTED
      | typeof TelemetryEvents.WORKFLOW_RUN_IMAGE_OUTPUT_RESOLVED,
    payload: {
      started_at_unix_ms: number
      duration_ms: number
      outcome?: RunImageOutputOutcome
    }
  ) => void
}

export function isDesktopRunImageOutputHost(): boolean {
  return isDesktop || window.__comfyDesktop2 !== undefined
}

export function getDesktopRunImageOutputBridge() {
  const bridge: RunImageOutputBridge | undefined =
    window.__comfyDesktop2?.Telemetry
  return typeof bridge?.captureRunImageOutput === 'function'
    ? bridge
    : undefined
}
