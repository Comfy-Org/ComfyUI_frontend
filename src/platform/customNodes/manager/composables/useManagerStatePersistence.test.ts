import { describe, expect, it, vi } from 'vitest'

import { useManagerStatePersistence } from './useManagerStatePersistence'

vi.unmock(import('@comfyorg/telemetry/reportError'))

describe('useManagerStatePersistence', () => {
  it('reports an unexpected write failure once', () => {
    const failure = new Error('Storage driver failed')
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw failure
    })
    const { reset } = useManagerStatePersistence()

    reset()
    reset()

    expect(console.warn).toHaveBeenCalledExactlyOnceWith(
      '[Reported error]: error_persisting_manager_ui_state',
      failure,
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

    expect(console.warn).not.toHaveBeenCalled()
  })
})
