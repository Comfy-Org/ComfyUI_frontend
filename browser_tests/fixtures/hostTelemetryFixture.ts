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
  hostErrorReports: CapturedHostErrorReport[]
}>({
  hostTelemetry: async ({ browserName: _browserName }, use) => {
    await use([])
  },
  hostErrorReports: async ({ browserName: _browserName }, use) => {
    await use([])
  },
  page: async ({ page, hostTelemetry, hostErrorReports }, use) => {
    await page.exposeFunction(
      '__captureHostTelemetry',
      (captured: CapturedTelemetryEvent) => {
        hostTelemetry.push(captured)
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
