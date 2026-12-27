import { reportError } from '@comfyorg/telemetry/reportError'
import { expect, it, vi } from 'vitest'

vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@/platform/telemetry/initErrorReporter'), () => ({}))
vi.mock(import('@/platform/telemetry/initDatadogRum'), () => ({
  initDatadogRum: vi.fn(() => Promise.reject(new Error('RUM init failed'))),
}))
vi.mock(import('./main'), () => ({}))

it('reports a cloud RUM init failure instead of swallowing it', async () => {
  vi.stubGlobal('__DISTRIBUTION__', 'cloud')

  await import('./bootstrap')

  expect(reportError).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ message: 'RUM init failed' }),
    {
      errorType: 'datadog_rum_init_failed',
      surface: 'platform',
      level: 'warning',
      sentryMode: 'once_per_page',
    },
  )
})
