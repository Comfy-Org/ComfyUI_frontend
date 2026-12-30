import type { ErrorReporterDependencies } from '@comfyorg/telemetry/reportError'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { reportedError } from '@/testing/reportedError'

import type * as ManagerStatePersistence from './useManagerStatePersistence'

vi.unmock(import('@comfyorg/telemetry/reportError'))
const captureException = vi.fn<ErrorReporterDependencies['captureException']>()
let useManagerStatePersistence: typeof ManagerStatePersistence.useManagerStatePersistence

describe('useManagerStatePersistence', () => {
  beforeEach(async () => {
    vi.resetModules()
    const { configureErrorReporter } =
      await import('@comfyorg/telemetry/reportError')
    const persistence = await import('./useManagerStatePersistence')
    useManagerStatePersistence = persistence.useManagerStatePersistence
    configureErrorReporter({
      captureException,
      isSentryEnabled: () => true,
      isCloud: () => false,
      isHostTelemetryEnabled: () => false,
      getDesktopTelemetry: () => undefined,
    })
  })

  it('reports an unexpected write failure once', () => {
    const failure = new Error('Storage driver failed')
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw failure
    })
    const { reset } = useManagerStatePersistence()

    reset()
    reset()

    expect(captureException).toHaveBeenCalledExactlyOnceWith(
      ...reportedError(failure, {
        errorType: 'error_persisting_manager_ui_state',
        surface: 'platform',
        level: 'warning',
      }),
    )
  })

  it.for([
    ['a full storage', new DOMException('full', 'QuotaExceededError')],
    ['a blocked storage', new DOMException('blocked', 'SecurityError')],
  ] as const)('does not report %s', ([, failure]) => {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw failure
    })
    const { reset } = useManagerStatePersistence()

    reset()

    expect(captureException).not.toHaveBeenCalled()
  })
})
