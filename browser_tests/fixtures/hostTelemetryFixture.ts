import { networkIsolationFixture as base } from '@e2e/fixtures/networkIsolationFixture'

export interface CapturedTelemetryEvent {
  event: string
  properties: Record<string, unknown>
}

/**
 * A `reportError()` call as the Desktop bridge receives it.
 *
 * `properties` is the flattened tag bag `reportError` builds — the caller's
 * `tags` plus `error_type`, `surface` and `level`. Reading the report here is
 * the only way a browser spec can see it: Sentry is not initialized in E2E and
 * Datadog RUM is gated on a comfy.org hostname, so those two sinks are inert
 * and the report only pends. The bridge leg is a production path of its own
 * (`main.ts` registers the host sink whenever `window.__comfyDesktop2` exists),
 * not a hook added for tests.
 */
export interface CapturedHostErrorReport {
  message: string
  stack?: string
  properties: Record<string, unknown>
}

/**
 * Build stamp the host sink adds to every event (`HostTelemetrySink`).
 *
 * It is the same on every event, so `hostTelemetry` strips it and specs keep
 * asserting only the properties their feature emits. The unstripped events,
 * stamp included, are in `hostTelemetryRaw`.
 */
const BUILD_STAMP_KEYS = ['frontend_version', 'frontend_commit'] as const

function withoutBuildStamp(
  properties: Record<string, unknown> | undefined
): Record<string, unknown> {
  const rest = { ...properties }
  for (const key of BUILD_STAMP_KEYS) delete rest[key]
  return rest
}

/** Properties of every captured `event`, in the order the host received them. */
export function capturedProperties(
  captured: CapturedTelemetryEvent[],
  event: string
): Record<string, unknown>[] {
  return captured
    .filter((entry) => entry.event === event)
    .map(({ properties }) => properties)
}

export const hostTelemetryFixture = base.extend<{
  hostTelemetry: CapturedTelemetryEvent[]
  hostTelemetryRaw: CapturedTelemetryEvent[]
  hostErrorReports: CapturedHostErrorReport[]
}>({
  hostTelemetry: async ({ browserName: _browserName }, use) => {
    await use([])
  },
  hostTelemetryRaw: async ({ browserName: _browserName }, use) => {
    await use([])
  },
  hostErrorReports: async ({ browserName: _browserName }, use) => {
    await use([])
  },
  page: async (
    { page, hostTelemetry, hostTelemetryRaw, hostErrorReports },
    use
  ) => {
    await page.exposeFunction(
      '__captureHostTelemetry',
      (captured: CapturedTelemetryEvent) => {
        hostTelemetryRaw.push(captured)
        hostTelemetry.push({
          event: captured.event,
          properties: withoutBuildStamp(captured.properties)
        })
      }
    )
    await page.exposeFunction(
      '__captureHostErrorReport',
      (captured: CapturedHostErrorReport) => {
        hostErrorReports.push(captured)
      }
    )
    await page.addInitScript(() => {
      Object.assign(window, {
        __comfyDesktop2: {
          isRemote: () => false,
          Telemetry: {
            capture: (event: string, properties: Record<string, unknown>) => {
              void window.__captureHostTelemetry?.({ event, properties })
            },
            captureException: (
              error: { message: string; stack?: string },
              properties: Record<string, unknown>
            ) => {
              void window.__captureHostErrorReport?.({
                message: error.message,
                stack: error.stack,
                properties
              })
            }
          }
        }
      })
    })
    await use(page)
  }
})
