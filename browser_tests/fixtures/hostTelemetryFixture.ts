import { networkIsolationFixture as base } from '@e2e/fixtures/networkIsolationFixture'

export interface CapturedTelemetryEvent {
  event: string
  properties: Record<string, unknown>
}

export interface CapturedHostErrorReport {
  message: string
  stack?: string
  properties: Record<string, unknown>
}

const BUILD_STAMP_KEYS = ['frontend_version', 'frontend_commit'] as const

function withoutBuildStamp(
  properties: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const rest = { ...properties }
  for (const key of BUILD_STAMP_KEYS) delete rest[key]
  return rest
}

export function capturedProperties(
  captured: CapturedTelemetryEvent[],
  event: string,
): Record<string, unknown>[] {
  return captured
    .filter((entry) => entry.event === event)
    .map(({ properties }) => properties)
}

export const hostTelemetryFixture = base.extend<{
  hostTelemetryWithoutBuildStamp: CapturedTelemetryEvent[]
  hostTelemetryRaw: CapturedTelemetryEvent[]
  hostErrorReports: CapturedHostErrorReport[]
}>({
  hostTelemetryWithoutBuildStamp: async (
    { browserName: _browserName },
    use,
  ) => {
    await use([])
  },
  hostTelemetryRaw: async ({ browserName: _browserName }, use) => {
    await use([])
  },
  hostErrorReports: async ({ browserName: _browserName }, use) => {
    await use([])
  },
  page: async (
    {
      page,
      hostTelemetryWithoutBuildStamp,
      hostTelemetryRaw,
      hostErrorReports,
    },
    use,
  ) => {
    await page.exposeFunction(
      '__captureHostTelemetry',
      (captured: CapturedTelemetryEvent) => {
        hostTelemetryRaw.push(captured)
        hostTelemetryWithoutBuildStamp.push({
          event: captured.event,
          properties: withoutBuildStamp(captured.properties),
        })
      },
    )
    await page.exposeFunction(
      '__captureHostErrorReport',
      (captured: CapturedHostErrorReport) => {
        hostErrorReports.push(captured)
      },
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
              properties: Record<string, unknown>,
            ) => {
              void window.__captureHostErrorReport?.({
                message: error.message,
                stack: error.stack,
                properties,
              })
            },
          },
        },
      })
    })
    await use(page)
  },
})
