import { captureException, isEnabled as isSentryEnabled } from '@sentry/vue'

import { configureErrorReporter } from '@comfyorg/telemetry/reportError'

import { isCloud } from '@/platform/distribution/types'

import {
  isHostTelemetryEnabled,
  isHostTelemetryOptedOut,
} from './hostTelemetryEnabled'

configureErrorReporter({
  captureException,
  isSentryEnabled,
  isCloud: () => isCloud,
  isHostTelemetryEnabled,
  isHostTelemetryOptedOut,
  getDesktopTelemetry: () => window.__comfyDesktop2?.Telemetry,
  frontendVersion: __COMFYUI_FRONTEND_VERSION__,
})
