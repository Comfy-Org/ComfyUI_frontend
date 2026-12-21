import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ComfyApi } from './ComfyApi'
import type { ComfyApiPorts, ServerSocketPolicy } from './ComfyApi'

const widgetPolicy: ServerSocketPolicy = {
  statusFeatures: { widget_status: 'widget' },
  identityFeatures: ['widget'],
  isMirroredFrame: (type) => type.startsWith('widget_stream_'),
}

const ports: ComfyApiPorts = {
  isCloud: false,
  featureFlagOverride: () => undefined,
  onFreeMemory: () => {},
  socketPolicy: widgetPolicy,
}

describe('ComfyApi server socket policy', () => {
  let onMessage: (event: { data: string }) => void

  beforeEach(() => {
    vi.stubGlobal(
      'WebSocket',
      vi.fn(function (this: Record<string, unknown>) {
        Object.assign(this, {
          readyState: 1,
          send: vi.fn(),
          close: vi.fn(),
          removeEventListener: vi.fn(),
          addEventListener: (
            event: string,
            handler: (event: { data: string }) => void,
          ) => {
            if (event === 'message') onMessage = handler
          },
        })
      }),
    )
  })

  const send = (type: string, data: unknown) =>
    onMessage({ data: JSON.stringify({ type, data }) })

  it('replaces the mapped feature with a status frame and dispatches it', async () => {
    const api = new ComfyApi(ports)
    await api.init()
    api.serverFeatureFlags.value = {
      api_version: '1.0.0',
      widget: { state: 'failed', reason: 'boom' },
    }
    send('widget_status', { state: 'starting' })
    expect(api.serverFeatureFlags.value).toEqual({
      api_version: '1.0.0',
      widget: { state: 'starting' },
    })

    const onStatus = vi.fn()
    api.addCustomEventListener('widget_status', onStatus)

    send('widget_status', { state: 'ready' })

    expect(api.serverFeatureFlags.value).toEqual({
      api_version: '1.0.0',
      widget: { state: 'ready' },
    })
    expect(onStatus).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ detail: { state: 'ready' } }),
    )
  })

  it('drops identity features on a socket identity reset', async () => {
    const api = new ComfyApi(ports)
    api.serverFeatureFlags.value = {
      api_version: '1.0.0',
      widget: { state: 'ready' },
    }

    void api.resetSocket()

    expect(api.serverFeatureFlags.value).toEqual({ api_version: '1.0.0' })
  })

  it('does not report unlistened mirrored frames as unknown', async () => {
    const api = new ComfyApi(ports)
    await api.init()

    send('widget_stream_delta', {})
    send('widget_unlisted', {})

    expect(console.error).not.toHaveBeenCalledWith(
      'Unknown message type widget_stream_delta',
    )
    expect(console.error).toHaveBeenCalledWith(
      'Unknown message type widget_unlisted',
    )
  })

  it.for([
    { name: 'another policy', socketPolicy: widgetPolicy },
    { name: 'no policy', socketPolicy: undefined },
  ])('keeps Agent frames unknown with $name', async ({ socketPolicy }) => {
    const api = new ComfyApi({ ...ports, socketPolicy })
    await api.init()
    api.serverFeatureFlags.value = { api_version: '1.0.0' }

    send('agent_status', { state: 'ready' })

    expect(api.serverFeatureFlags.value).toEqual({ api_version: '1.0.0' })
    expect(console.error).toHaveBeenCalledWith(
      'Unknown message type agent_status',
    )
  })
})
