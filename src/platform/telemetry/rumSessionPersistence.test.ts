import { datadogRum } from '@datadog/browser-rum'
import { describe, expect, it, vi } from 'vitest'

import {
  COMFY_RUM_APPLICATION,
  COMFY_RUM_SESSION_PERSISTENCE,
} from '@comfyorg/shared-frontend-utils/telemetry'

describe('RUM session persistence with site data blocked', () => {
  it('still starts a session through the in-memory fallback', () => {
    vi.spyOn(document, 'cookie', 'get').mockReturnValue('')
    vi.spyOn(document, 'cookie', 'set').mockImplementation(() => {})
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Access is denied', 'SecurityError')
    })

    datadogRum.init({
      ...COMFY_RUM_APPLICATION,
      service: 'comfy-cloud-frontend',
      env: 'test-v2',
      sessionSampleRate: 100,
      sessionReplaySampleRate: 0,
      sessionPersistence: COMFY_RUM_SESSION_PERSISTENCE,
    })

    expect(datadogRum.getInternalContext()?.session_id).toEqual(
      expect.any(String),
    )
  })
})
