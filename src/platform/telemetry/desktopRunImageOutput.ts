import type { ComfyDesktop2TelemetryBridge } from '@comfyorg/comfyui-desktop-bridge-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { TelemetryEvents } from '@comfyorg/telemetry/types'
import type {
  RunImageOutputMetadata,
  RunImageOutputOutcome
} from '@comfyorg/telemetry/types'

import { isDesktop } from '@/platform/distribution/types'

type RunImageOutputBridge = ComfyDesktop2TelemetryBridge & {
  isLocalRunImageOutputEnabled?: () => Promise<boolean>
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

const LOCAL_FLAG_REFRESH_MS = 60_000
const LOCAL_FLAG_MAX_AGE_MS = 120_000
let localFlagExpiresAt = 0
let reportedDispatchFailure = false

export function isLocalDesktopRunImageOutputEnabled(): boolean {
  return Date.now() < localFlagExpiresAt
}

export function startLocalDesktopRunImageOutputFlag():
  | (() => void)
  | undefined {
  const bridge = getDesktopRunImageOutputBridge()
  const readFlag = bridge?.isLocalRunImageOutputEnabled?.bind(bridge)
  if (!readFlag) return

  let stopped = false
  let refreshing = false
  let reportedReadFailure = false
  const refresh = async (): Promise<void> => {
    if (refreshing) return
    refreshing = true
    try {
      const enabled = await readFlag()
      if (!stopped)
        localFlagExpiresAt = enabled ? Date.now() + LOCAL_FLAG_MAX_AGE_MS : 0
    } catch (error) {
      if (stopped) return
      localFlagExpiresAt = 0
      if (!reportedReadFailure) {
        reportedReadFailure = true
        reportError(error, {
          errorType: 'failure_reading_desktop_run_image_enrollment',
          surface: 'platform',
          level: 'warning'
        })
      }
    } finally {
      refreshing = false
    }
  }

  const refreshInBackground = () => {
    void refresh()
  }
  refreshInBackground()
  const timer = window.setInterval(refreshInBackground, LOCAL_FLAG_REFRESH_MS)
  window.addEventListener('focus', refreshInBackground)
  return () => {
    stopped = true
    localFlagExpiresAt = 0
    window.clearInterval(timer)
    window.removeEventListener('focus', refreshInBackground)
  }
}

export function forwardDesktopRunImageOutput(
  metadata: RunImageOutputMetadata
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
        ...(metadata.phase === 'resolved' && { outcome: metadata.outcome })
      }
    )
  } catch (error) {
    if (reportedDispatchFailure) return
    reportedDispatchFailure = true
    reportError(error, {
      errorType: 'failure_dispatching_desktop_run_image_output',
      surface: 'platform',
      level: 'warning'
    })
  }
}
