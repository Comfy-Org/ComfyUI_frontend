import { reportError } from '@comfyorg/telemetry/reportError'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  isLocalDesktopRunImageOutputEnabled,
  startLocalDesktopRunImageOutputFlag
} from './desktopRunImageOutput'

vi.mock(import('@comfyorg/telemetry/reportError'))

describe('local Desktop Run image enrollment', () => {
  const readFlag = vi.fn<() => Promise<boolean>>()
  let stop: (() => void) | undefined

  beforeEach(() => {
    vi.useFakeTimers()
    readFlag.mockReset()
    vi.stubGlobal('__comfyDesktop2', {
      Telemetry: {
        captureRunImageOutput: vi.fn(),
        isLocalRunImageOutputEnabled: readFlag
      }
    })
  })

  afterEach(() => {
    stop?.()
    stop = undefined
  })

  it('keeps a healthy editor enrolled after sitting idle', async () => {
    readFlag.mockResolvedValue(true)
    stop = startLocalDesktopRunImageOutputFlag()
    expect(isLocalDesktopRunImageOutputEnabled()).toBe(false)

    await vi.advanceTimersByTimeAsync(185_000)

    expect(isLocalDesktopRunImageOutputEnabled()).toBe(true)
  })

  it('drops an existing grant when the focused editor receives false', async () => {
    readFlag.mockResolvedValueOnce(true).mockResolvedValue(false)
    stop = startLocalDesktopRunImageOutputFlag()
    await vi.advanceTimersByTimeAsync(0)
    expect(isLocalDesktopRunImageOutputEnabled()).toBe(true)

    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)

    expect(isLocalDesktopRunImageOutputEnabled()).toBe(false)
  })

  it('fails closed and reports only the first refresh error', async () => {
    const initialError = new Error('offline')
    readFlag
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(initialError)
      .mockRejectedValueOnce(new Error('still offline'))
    stop = startLocalDesktopRunImageOutputFlag()
    await vi.advanceTimersByTimeAsync(0)
    expect(isLocalDesktopRunImageOutputEnabled()).toBe(true)

    await vi.advanceTimersByTimeAsync(60_000)
    expect(isLocalDesktopRunImageOutputEnabled()).toBe(false)

    await vi.advanceTimersByTimeAsync(60_000)
    expect(reportError).toHaveBeenCalledExactlyOnceWith(initialError, {
      errorType: 'failure_reading_desktop_run_image_enrollment',
      surface: 'platform',
      level: 'warning'
    })
  })

  it('expires a true result when refreshing is suspended', async () => {
    readFlag.mockResolvedValue(true)
    stop = startLocalDesktopRunImageOutputFlag()
    await vi.advanceTimersByTimeAsync(0)
    expect(isLocalDesktopRunImageOutputEnabled()).toBe(true)

    vi.setSystemTime(Date.now() + 121_000)

    expect(isLocalDesktopRunImageOutputEnabled()).toBe(false)
  })
})
