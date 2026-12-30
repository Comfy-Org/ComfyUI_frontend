import { beforeEach, expect, it, vi } from 'vitest'

import type { ImageFilterRequest } from '@/core/graph/preview/imageFilterMessages'

beforeEach(() => vi.resetModules())

it('hands the filtered pixels back without copying them', async () => {
  const postMessage = vi.fn()
  const scope: {
    onmessage?: (event: MessageEvent<ImageFilterRequest>) => void
    postMessage: typeof postMessage
  } = { postMessage }
  vi.stubGlobal('self', scope)
  await import('@/core/graph/preview/imageFilter.worker')

  scope.onmessage?.(
    new MessageEvent('message', {
      data: {
        pixels: {
          width: 1,
          height: 1,
          data: new Uint8ClampedArray([10, 20, 30, 7]),
        },
        filter: 'invert',
        params: {},
      },
    }),
  )

  const [filtered, options] = postMessage.mock.calls[0]
  expect([...filtered.data]).toEqual([245, 235, 225, 7])
  expect(options.transfer).toEqual([filtered.data.buffer])
})

it('raises an error when its request cannot be read, so the page stops waiting', async () => {
  const scope: {
    onmessageerror?: () => void
    reportError: typeof self.reportError
  } = { reportError: vi.fn() }
  vi.stubGlobal('self', scope)
  await import('@/core/graph/preview/imageFilter.worker')

  scope.onmessageerror?.()

  expect(scope.reportError).toHaveBeenCalledExactlyOnceWith(expect.any(Error))
})
