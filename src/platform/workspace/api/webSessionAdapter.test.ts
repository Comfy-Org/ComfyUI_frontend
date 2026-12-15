import axios, { AxiosError } from 'axios'
import { expect, it, vi } from 'vitest'

import type { WebSessionSend } from '@comfyorg/api-client/webSessionFetch'

import { createWebSessionAdapter } from '@/platform/remote/ingest/webSessionAdapter'

it('reports a web-session timeout as a timeout instead of a cancellation', async () => {
  const timeoutError = new DOMException('Timed out', 'TimeoutError')
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(
    AbortSignal.abort(timeoutError)
  )
  const send = vi.fn<WebSessionSend>((_, { signal }) => {
    throw signal?.reason
  })
  const client = axios.create({ adapter: createWebSessionAdapter(send) })

  await expect(
    client.get('/workspaces', { timeout: 10 })
  ).rejects.toMatchObject({ code: AxiosError.ETIMEDOUT })
})

it('reports a timeout while reading the response body as a timeout with no response', async () => {
  const timeoutError = new DOMException('signal timed out', 'TimeoutError')
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(
    AbortSignal.abort(timeoutError)
  )
  const send = vi.fn<WebSessionSend>(async () => {
    const response = new Response('{}', { status: 200 })
    vi.spyOn(response, 'text').mockRejectedValue(timeoutError)
    return response
  })
  const client = axios.create({ adapter: createWebSessionAdapter(send) })

  const error = await client
    .get('/workspaces/w-1/deployments', { timeout: 10 })
    .catch((err: unknown) => err)

  if (!axios.isAxiosError(error)) throw new Error('expected an AxiosError')
  expect(error.code).toBe(AxiosError.ETIMEDOUT)
  expect(error.response).toBeUndefined()
})

it('reports a dropped connection while reading the response body as a network error', async () => {
  const send = vi.fn<WebSessionSend>(async () => {
    const response = new Response('{}', { status: 200 })
    vi.spyOn(response, 'text').mockRejectedValue(
      new TypeError('Failed to fetch')
    )
    return response
  })
  const client = axios.create({ adapter: createWebSessionAdapter(send) })

  const error = await client
    .get('/workspaces/w-1/deployments')
    .catch((err: unknown) => err)

  if (!axios.isAxiosError(error)) throw new Error('expected an AxiosError')
  expect(error.code).toBe(AxiosError.ERR_NETWORK)
  expect(error.response).toBeUndefined()
})
