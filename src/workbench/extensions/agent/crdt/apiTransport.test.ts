import { afterEach, describe, expect, it, vi } from 'vitest'
import { fromPartial } from '@total-typescript/shoehorn'

import { ComfyApi } from '@comfyorg/api-client/ComfyApi'
import type { ComfyApiPorts } from '@comfyorg/api-client/ComfyApi'
import { reportError } from '@comfyorg/telemetry/reportError'

import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { useSettingStore } from '@/platform/settings/settingStore'

import { DocFrameClient } from './docFrameClient'
import { clearDevEvents, devEvents, stringifyDevEvents } from './crdtLog'

vi.mock(import('@comfyorg/telemetry/reportError'))

const ports: ComfyApiPorts = {
  isCloud: false,
  featureFlagOverride: () => undefined,
  onFreeMemory: () => {}
}

function setCrdtDebugEnabled(enabled: boolean): void {
  useRemoteConfigStore().acceptConfig(
    { 'Comfy.Agent.CrdtDebug': enabled },
    false
  )
}

describe('document frames through api', () => {
  afterEach(() => {
    clearDevEvents()
  })

  it.for([
    undefined,
    WebSocket.CONNECTING,
    WebSocket.CLOSING,
    WebSocket.CLOSED
  ])('refuses to send when socket state is %s', (readyState) => {
    const api = new ComfyApi(ports)
    const send = vi.fn()
    api.socket =
      readyState === undefined
        ? null
        : fromPartial<WebSocket>({ readyState, send })
    expect(
      api.sendDocFrame({
        type: 'doc_unsubscribe',
        data: { v: 1, workflow_id: 'wf' }
      })
    ).toBe(false)
    expect(send).not.toHaveBeenCalled()
  })

  it('refuses unserializable workflows without sending a frame', () => {
    const api = new ComfyApi(ports)
    const send = vi.fn()
    api.socket = fromPartial<WebSocket>({ readyState: WebSocket.OPEN, send })

    expect(
      api.sendDocFrame({
        type: 'doc_reseed',
        data: { v: 1, workflow_id: 'wf', expected_seq: 7, workflow: { id: 1n } }
      })
    ).toBe(false)
    expect(send).not.toHaveBeenCalled()
    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ errorType: 'failure_sending_agent_doc_frame' })
    )
  })

  it('serializes typed frames and redacts the outbound diagnostic', () => {
    const api = new ComfyApi(ports)
    const send = vi.fn()
    api.socket = fromPartial<WebSocket>({ readyState: WebSocket.OPEN, send })
    const client = new DocFrameClient(api)
    setCrdtDebugEnabled(true)
    useSettingStore().settingValues['Comfy.Agent.CrdtDebug.Level'] = 'trace'

    expect(
      client.reseed('wf', 7, {
        value: 'secret-prompt',
        signed_url: 'secret-url',
        token: 'secret-token'
      })
    ).toBe(true)
    expect(send).toHaveBeenCalledWith(
      JSON.stringify({
        type: 'doc_reseed',
        data: {
          v: 1,
          workflow_id: 'wf',
          expected_seq: 7,
          workflow: {
            value: 'secret-prompt',
            signed_url: 'secret-url',
            token: 'secret-token'
          }
        }
      })
    )
    expect(devEvents.value.at(-1)?.detail).toMatchObject({
      delivered: true,
      frame: {
        type: 'doc_reseed',
        data: {
          workflow: '[REDACTED]'
        }
      }
    })
    expect(devEvents.value.at(-1)?.detail).toEqual(
      vi.mocked(console.debug).mock.calls.at(-1)?.at(-1)
    )
    expect(JSON.stringify(devEvents.value)).not.toContain('secret-prompt')
    expect(JSON.stringify(vi.mocked(console.debug).mock.calls)).not.toContain(
      'secret-prompt'
    )
    expect(JSON.stringify(vi.mocked(console.debug).mock.calls)).not.toContain(
      'secret-url'
    )
    const copied = stringifyDevEvents(devEvents.value)
    expect(copied).not.toContain('secret-prompt')
    expect(copied).not.toContain('secret-token')
    expect(copied).not.toContain('secret-url')
    client.destroy()
  })

  it('does not parse outbound frames while the debug instrument is off', () => {
    const api = new ComfyApi(ports)
    api.socket = fromPartial<WebSocket>({
      readyState: WebSocket.OPEN,
      send: vi.fn()
    })
    const client = new DocFrameClient(api)
    setCrdtDebugEnabled(false)
    const parse = vi.spyOn(JSON, 'parse')

    expect(client.unsubscribe('wf')).toBe(true)

    expect(parse).not.toHaveBeenCalled()
    expect(devEvents.value).toEqual([])
    client.destroy()
  })

  it('routes socket frames to registered clients and removes a destroyed client', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('WebSocket', class extends EventTarget {})
    const api = new ComfyApi(ports)
    await api.init()
    const first = new DocFrameClient(api)
    const second = new DocFrameClient(api)
    const firstListener = vi.fn()
    const secondListener = vi.fn()
    first.addEventListener('doc_reset', firstListener)
    second.addEventListener('doc_reset', secondListener)
    const event = new MessageEvent('message', {
      data: JSON.stringify({
        type: 'doc_reset',
        data: { v: 1, workflow_id: 'wf', seq: 43, lineage_seq: 7 }
      })
    })
    api.socket?.dispatchEvent(event)
    first.destroy()
    first.destroy()
    api.socket?.dispatchEvent(event)
    expect(firstListener).toHaveBeenCalledTimes(1)
    expect(secondListener).toHaveBeenCalledTimes(2)
    expect(secondListener.mock.calls[0][0].detail).toEqual({
      workflowId: 'wf',
      seq: 43,
      lineageSeq: 7
    })
    second.destroy()
    api.socket?.dispatchEvent(event)
    expect(secondListener).toHaveBeenCalledTimes(2)
    api.socket = null
  })
})
