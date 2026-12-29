import { reportError } from '@comfyorg/telemetry/reportError'
import { expect, it, vi } from 'vitest'

import { forwardDesktopRunImageOutput } from './desktopRunImageOutput'

vi.mock(import('@comfyorg/telemetry/reportError'))

it('reports a persistent Desktop Run relay failure once', () => {
  const firstFailure = new Error('native relay unavailable')
  const captureRunImageOutput = vi
    .fn()
    .mockImplementationOnce(() => {
      throw firstFailure
    })
    .mockImplementationOnce(() => {
      throw new Error('native relay still unavailable')
    })
  vi.stubGlobal('__comfyDesktop2', { Telemetry: { captureRunImageOutput } })
  const run = {
    execution_mode: 'local',
    surface: 'vue_graph',
    output_kind: 'persisted_image',
    started_at_unix_ms: 1,
  } as const

  forwardDesktopRunImageOutput({ ...run, phase: 'started', duration_ms: 1 })
  forwardDesktopRunImageOutput({
    ...run,
    phase: 'resolved',
    duration_ms: 5,
    outcome: 'cache_only',
  })

  expect(captureRunImageOutput).toHaveBeenCalledTimes(2)
  expect(reportError).toHaveBeenCalledExactlyOnceWith(firstFailure, {
    errorType: 'failure_dispatching_desktop_run_image_output',
    surface: 'platform',
    level: 'warning',
  })
})
