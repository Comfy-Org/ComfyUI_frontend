import type { ComfyDesktop2TelemetryBridge } from '@comfyorg/comfyui-desktop-bridge-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { TelemetryEvents } from '@comfyorg/telemetry/types'
import type {
  RunImageOutputMetadata,
  RunImageOutputOutcome,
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
    },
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

let reportedDispatchFailure = false

export function forwardDesktopRunImageOutput(
  metadata: RunImageOutputMetadata,
): void {
  const { started_at_unix_ms, duration_ms } = metadata
  try {
    getDesktopRunImageOutputBridge()?.captureRunImageOutput?.(
      metadata.phase === 'started'
        ? TelemetryEvents.WORKFLOW_RUN_IMAGE_OUTPUT_STARTED
        : TelemetryEvents.WORKFLOW_RUN_IMAGE_OUTPUT_RESOLVED,
      {
        started_at_unix_ms,
        duration_ms,
        ...(metadata.phase === 'resolved' && { outcome: metadata.outcome }),
      },
    )
  } catch (error) {
    if (reportedDispatchFailure) return
    reportedDispatchFailure = true
    reportError(error, {
      errorType: 'failure_dispatching_desktop_run_image_output',
      surface: 'platform',
      level: 'warning',
    })
  }
}
